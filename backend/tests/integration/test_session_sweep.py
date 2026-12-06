"""The session sweep deletes dead sessions, counts them, and touches nothing else."""

import importlib.util
import uuid
from datetime import timedelta
from pathlib import Path

from sqlalchemy import func, select

from app.core.db import async_session_factory
from app.modules.audit.models import AuditEvent
from app.modules.identity.models import Session, User, utcnow
from app.modules.identity.sweep import sweep_sessions


async def _seed(db) -> dict[str, uuid.UUID]:
    """One user with a live, an expired, a revoked and an expired-and-revoked session."""
    user = User(email=f"sweep+{uuid.uuid4().hex[:8]}@rinavi.test", display_name="Sweep")
    db.add(user)
    await db.flush()
    now = utcnow()
    rows = {
        "live": Session(
            user_id=user.id, token_hash=uuid.uuid4().hex, expires_at=now + timedelta(hours=1)
        ),
        "expired": Session(
            user_id=user.id, token_hash=uuid.uuid4().hex, expires_at=now - timedelta(minutes=1)
        ),
        "revoked": Session(
            user_id=user.id,
            token_hash=uuid.uuid4().hex,
            expires_at=now + timedelta(hours=1),
            revoked_at=now,
        ),
        "both": Session(
            user_id=user.id,
            token_hash=uuid.uuid4().hex,
            expires_at=now - timedelta(hours=1),
            revoked_at=now - timedelta(hours=2),
        ),
    }
    db.add_all(rows.values())
    db.add(
        AuditEvent(
            actor_user_id=user.id,
            action="identity.signed_in",
            resource_type="user",
            resource_id=str(user.id),
        )
    )
    await db.commit()
    return {name: row.id for name, row in rows.items()} | {"user": user.id}


async def _session_ids(db, user_id: uuid.UUID) -> set[uuid.UUID]:
    result = await db.execute(select(Session.id).where(Session.user_id == user_id))
    return set(result.scalars())


async def _audit_count(db, user_id: uuid.UUID) -> int:
    statement = (
        select(func.count()).select_from(AuditEvent).where(AuditEvent.actor_user_id == user_id)
    )
    return int((await db.execute(statement)).scalar_one())


async def test_sweep_deletes_expired_and_revoked_and_keeps_live_and_audit() -> None:
    async with async_session_factory() as db:
        ids = await _seed(db)
        before_audit = await _audit_count(db, ids["user"])

        report = await sweep_sessions(db)

    # The schema is rebuilt per test, so the counts are exact.
    # "revoked" counts revoked rows at any time (two); "expired" counts only the
    # expired ones that were never revoked (one), so no row is counted twice.
    assert (report.revoked, report.expired) == (2, 1)
    assert report.total == report.revoked + report.expired
    assert report.dry_run is False
    async with async_session_factory() as db:
        assert await _session_ids(db, ids["user"]) == {ids["live"]}
        assert await db.get(User, ids["user"]) is not None
        assert await _audit_count(db, ids["user"]) == before_audit == 1
        assert report.remaining == 1


async def test_dry_run_counts_and_deletes_nothing() -> None:
    async with async_session_factory() as db:
        ids = await _seed(db)
        everything = {ids["live"], ids["expired"], ids["revoked"], ids["both"]}

        report = await sweep_sessions(db, dry_run=True)

        assert report.dry_run is True
        assert (report.revoked, report.expired, report.remaining) == (2, 1, 1)
        assert await _session_ids(db, ids["user"]) == everything
        assert "would delete" in report.lines()[0]


async def test_a_second_sweep_deletes_nothing_more() -> None:
    async with async_session_factory() as db:
        ids = await _seed(db)
        await sweep_sessions(db)

        again = await sweep_sessions(db)

        assert again.total == 0
        assert await _session_ids(db, ids["user"]) == {ids["live"]}


async def test_expiry_boundary_matches_the_app_check() -> None:
    # get_user_for_token rejects a session when expires_at < now: one at exactly
    # `now` is still live and must survive.
    async with async_session_factory() as db:
        user = User(email=f"edge+{uuid.uuid4().hex[:8]}@rinavi.test", display_name="Edge")
        db.add(user)
        await db.flush()
        moment = utcnow()
        edge = Session(user_id=user.id, token_hash=uuid.uuid4().hex, expires_at=moment)
        db.add(edge)
        await db.commit()

        await sweep_sessions(db, now=moment)

        assert await _session_ids(db, user.id) == {edge.id}


def _load_script():
    path = Path(__file__).resolve().parents[3] / "scripts" / "sweep_sessions.py"
    spec = importlib.util.spec_from_file_location("sweep_sessions", path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_command_defaults_to_deleting_and_accepts_dry_run() -> None:
    script = _load_script()
    assert script._parse_args([]).dry_run is False
    assert script._parse_args(["--dry-run"]).dry_run is True
