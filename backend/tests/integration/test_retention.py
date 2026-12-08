"""The retention runner removes dead rows and orphaned blobs, and nothing else."""

import os
import uuid
from datetime import UTC, timedelta
from pathlib import Path

import pytest
from sqlalchemy import select

from app.core.db import async_session_factory
from app.modules.audit.models import AuditEvent
from app.modules.identity.models import PilotInvite, Session, User, utcnow
from app.modules.retention.runner import (
    prune_audit,
    run_retention,
    sweep_blobs,
    sweep_invites,
)
from app.modules.vault.models import Document


async def _user(db) -> User:
    user = User(email=f"ret+{uuid.uuid4().hex[:8]}@rinavi.test", display_name="Retention")
    db.add(user)
    await db.flush()
    return user


def _invite(label: str, *, expires: timedelta, **fields) -> PilotInvite:
    return PilotInvite(
        label=label,
        token_hash=uuid.uuid4().hex + uuid.uuid4().hex,
        expires_at=utcnow() + expires,
        **fields,
    )


async def _labels(db) -> set[str]:
    return set((await db.execute(select(PilotInvite.label))).scalars())


async def test_only_unused_dead_invites_are_deleted() -> None:
    async with async_session_factory() as db:
        user = await _user(db)
        now = utcnow()
        db.add_all(
            [
                _invite("live", expires=timedelta(minutes=10)),
                _invite("expired", expires=timedelta(minutes=-1)),
                _invite("revoked", expires=timedelta(minutes=10), revoked_at=now),
                _invite(
                    "revoked-and-expired", expires=timedelta(minutes=-5), revoked_at=now
                ),
                # Used: it links the label to its synthetic account, so it stays
                # until that account is deleted, even long after it expired.
                _invite(
                    "used",
                    expires=timedelta(hours=-3),
                    consumed_at=now - timedelta(hours=4),
                    user_id=user.id,
                ),
            ]
        )
        await db.commit()

        report = await sweep_invites(db)

        # "revoked" counts every unused revoked invite; "expired" only the ones
        # never revoked, so nothing is counted twice.
        assert (report.revoked, report.expired, report.total) == (2, 1, 3)
        assert await _labels(db) == {"live", "used"}
        again = await sweep_invites(db)
        assert again.total == 0


async def test_invite_dry_run_deletes_nothing() -> None:
    async with async_session_factory() as db:
        db.add(_invite("expired", expires=timedelta(minutes=-1)))
        await db.commit()

        report = await sweep_invites(db, dry_run=True)

        assert (report.expired, report.dry_run) == (1, True)
        assert "would delete" in report.lines()[0]
        assert await _labels(db) == {"expired"}


async def _audit(db, action: str, age: timedelta) -> None:
    db.add(
        AuditEvent(
            actor_user_id=None,
            action=action,
            resource_type="user",
            resource_id="x",
            created_at=utcnow() - age,
        )
    )


async def _actions(db) -> list[str]:
    result = await db.execute(select(AuditEvent.action).order_by(AuditEvent.action))
    return list(result.scalars())


async def test_audit_events_are_untouched_unless_a_retention_is_given(tmp_path: Path) -> None:
    async with async_session_factory() as db:
        await _audit(db, "old.event", timedelta(days=900))
        await db.commit()

        report = await run_retention(db, tmp_path)

        assert report.audit is None
        assert "audit events: untouched" in report.lines()
        assert await _actions(db) == ["old.event"]


async def test_audit_prune_deletes_old_events_and_leaves_one_that_says_so() -> None:
    async with async_session_factory() as db:
        await _audit(db, "old.event", timedelta(days=40))
        await _audit(db, "recent.event", timedelta(days=2))
        await db.commit()

        report = await prune_audit(db, older_than=timedelta(days=30))

        assert (report.pruned, report.older_than_days, report.dry_run) == (1, 30, False)
        assert await _actions(db) == ["recent.event", "retention.audit_pruned"]
        marker = (
            await db.execute(
                select(AuditEvent).where(AuditEvent.action == "retention.audit_pruned")
            )
        ).scalar_one()
        assert marker.details == {"deleted": 1, "older_than_days": 30}
        assert marker.actor_user_id is None


async def test_audit_prune_dry_run_and_empty_runs_change_nothing() -> None:
    async with async_session_factory() as db:
        await _audit(db, "old.event", timedelta(days=40))
        await db.commit()

        dry = await prune_audit(db, older_than=timedelta(days=30), dry_run=True)
        assert (dry.pruned, dry.dry_run) == (1, True)
        assert await _actions(db) == ["old.event"]

        nothing = await prune_audit(db, older_than=timedelta(days=100))
        assert nothing.pruned == 0
        assert await _actions(db) == ["old.event"]


async def test_audit_retention_shorter_than_a_day_is_refused() -> None:
    async with async_session_factory() as db:
        with pytest.raises(ValueError, match="at least one day"):
            await prune_audit(db, older_than=timedelta(hours=23))


def _write_blob(root: Path, user: uuid.UUID, document: uuid.UUID, *, age: timedelta) -> Path:
    path = root / str(user) / f"{document}.bin"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"ciphertext")
    stamp = (utcnow() - age).replace(tzinfo=UTC).timestamp()
    os.utime(path, (stamp, stamp))
    return path


async def test_blob_sweep_keeps_a_blob_with_a_row_and_removes_an_orphan(
    tmp_path: Path,
) -> None:
    async with async_session_factory() as db:
        user = await _user(db)
        document = Document(
            user_id=user.id,
            original_filename="income.txt",
            content_type="text/plain",
            size_bytes=10,
        )
        db.add(document)
        await db.commit()
        kept = _write_blob(tmp_path, user.id, document.id, age=timedelta(days=3))
        orphan = _write_blob(tmp_path, user.id, uuid.uuid4(), age=timedelta(days=3))
        # A deleted account leaves a directory behind only if a purge failed.
        stranded = _write_blob(tmp_path, uuid.uuid4(), uuid.uuid4(), age=timedelta(days=3))
        # A document row whose file is gone is reported, never deleted.
        lost = Document(
            user_id=user.id, original_filename="lost.txt", content_type="text/plain", size_bytes=1
        )
        db.add(lost)
        await db.commit()

        report = await sweep_blobs(db, tmp_path)

        assert (report.orphaned, report.rows_without_blob, report.failed) == (2, 1, 0)
        assert kept.exists()
        assert not orphan.exists() and not stranded.exists()
        assert not stranded.parent.exists()
        assert await db.get(Document, lost.id) is not None


async def test_a_blob_whose_row_has_not_committed_yet_is_left_alone(tmp_path: Path) -> None:
    # An upload writes the file, then commits the row: the file is briefly an
    # "orphan". The grace period is what keeps that from being deleted.
    async with async_session_factory() as db:
        in_flight = _write_blob(tmp_path, uuid.uuid4(), uuid.uuid4(), age=timedelta(minutes=2))

        report = await sweep_blobs(db, tmp_path)

        assert (report.orphaned, report.too_new) == (0, 1)
        assert in_flight.exists()


async def test_one_pass_runs_every_step_and_a_second_pass_finds_nothing(tmp_path: Path) -> None:
    async with async_session_factory() as db:
        user = await _user(db)
        now = utcnow()
        db.add_all(
            [
                Session(
                    user_id=user.id,
                    token_hash=uuid.uuid4().hex,
                    expires_at=now + timedelta(hours=1),
                ),
                Session(
                    user_id=user.id,
                    token_hash=uuid.uuid4().hex,
                    expires_at=now - timedelta(hours=1),
                ),
                _invite("expired", expires=timedelta(minutes=-1)),
            ]
        )
        await _audit(db, "old.event", timedelta(days=900))
        await db.commit()
        orphan = _write_blob(tmp_path, user.id, uuid.uuid4(), age=timedelta(days=2))

        report = await run_retention(db, tmp_path)

        assert report.sessions is not None and report.sessions.total == 1
        assert report.invites is not None and report.invites.total == 1
        assert report.blobs is not None and report.blobs.orphaned == 1
        assert report.failed is False
        assert not orphan.exists()
        assert await _actions(db) == ["old.event"]

        again = await run_retention(db, tmp_path)

        assert again.sessions is not None and again.sessions.total == 0
        assert again.invites is not None and again.invites.total == 0
        assert again.blobs is not None and again.blobs.orphaned == 0


async def test_only_limits_the_pass_to_the_named_steps(tmp_path: Path) -> None:
    async with async_session_factory() as db:
        user = await _user(db)
        db.add(
            Session(
                user_id=user.id,
                token_hash=uuid.uuid4().hex,
                expires_at=utcnow() - timedelta(hours=1),
            )
        )
        db.add(_invite("expired", expires=timedelta(minutes=-1)))
        await db.commit()

        report = await run_retention(db, tmp_path, only=frozenset({"blobs"}))

        assert report.sessions is None and report.invites is None
        assert report.blobs is not None
        assert await _labels(db) == {"expired"}
        remaining = (await db.execute(select(Session))).scalars().all()
        assert len(remaining) == 1


async def test_a_dry_run_changes_no_rows_and_no_files(tmp_path: Path) -> None:
    async with async_session_factory() as db:
        user = await _user(db)
        db.add(
            Session(
                user_id=user.id,
                token_hash=uuid.uuid4().hex,
                expires_at=utcnow() - timedelta(hours=1),
            )
        )
        db.add(_invite("expired", expires=timedelta(minutes=-1)))
        await _audit(db, "old.event", timedelta(days=900))
        await db.commit()
        orphan = _write_blob(tmp_path, user.id, uuid.uuid4(), age=timedelta(days=2))

        report = await run_retention(
            db, tmp_path, dry_run=True, audit_older_than=timedelta(days=30)
        )

        assert report.sessions is not None and report.sessions.total == 1
        assert report.invites is not None and report.invites.total == 1
        assert report.blobs is not None and report.blobs.orphaned == 1
        assert report.audit is not None and report.audit.pruned == 1
        assert orphan.exists()
        assert await _labels(db) == {"expired"}
        assert await _actions(db) == ["old.event"]
        assert not any(" deleted" in line for line in report.lines())
