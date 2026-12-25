"""The between-session wipe (#126) against a temp storage root.

The retention policy (docs/compliance/retention-policy.md §3) says the wipe
**is** account deletion: every user-scoped row goes, blobs go first, and audit
rows survive severed — including the `account.deleted` row the wipe writes
itself. These tests seed one participant with a document, its
extracted field, a profile value, a draft, a completed case with an event, a
consent, a session, a credential, a consumed pilot invite and an unconsumed
re-issue for the same label, then read the result back.
"""

import importlib.util
import uuid
from datetime import timedelta
from pathlib import Path

import pytest
from sqlalchemy import func, select

from app.core.db import async_session_factory
from app.modules.applications.models import ApplicationDraft
from app.modules.audit.models import AuditEvent
from app.modules.consent.models import ConsentRecord
from app.modules.documents.models import ExtractedField
from app.modules.identity.models import Credential, PilotInvite, Session, User, utcnow
from app.modules.identity.wipe import WipeReport, wipe_all, wipe_participant
from app.modules.identity.wipe_verify import verify_participant
from app.modules.locker.models import ApplicationCase, CaseEvent
from app.modules.profile.models import ProfileValue
from app.modules.vault.models import Document


async def _seed(
    db,
    storage_root: Path,
    email: str = "pilot+p07@rinavi.test",
    label: str = "P07",
):
    """One synthetic participant, every user-scoped table populated."""
    user = User(email=email, display_name=email.split("@")[0])
    db.add(user)
    await db.flush()

    directory = storage_root / str(user.id)
    directory.mkdir(parents=True)
    (directory / f"{uuid.uuid4()}.bin").write_bytes(b"ciphertext")

    document = Document(
        user_id=user.id,
        original_filename="income.txt",
        content_type="text/plain",
        size_bytes=10,
        status="processed",
    )
    db.add(document)
    await db.flush()
    db.add(
        ExtractedField(
            document_id=document.id,
            field_key="full_name",
            value="Asha Devi",
            confidence="high",
            locator="p1",
        )
    )
    db.add(
        ProfileValue(
            user_id=user.id,
            field_key="full_name",
            value="Asha Devi",
            status="confirmed",
            source_document_id=document.id,
        )
    )
    draft = ApplicationDraft(
        user_id=user.id,
        service_slug="delhi-income-certificate",
        service_name="Income certificate",
        pack_version="1.0.0",
        template_snapshot={},
    )
    db.add(draft)
    await db.flush()
    case = ApplicationCase(
        user_id=user.id,
        draft_id=draft.id,
        service_slug="delhi-income-certificate",
        service_name="Income certificate",
        pack_version="1.0.0",
        packet_snapshot={},
        packet_text="packet",
    )
    db.add(case)
    await db.flush()
    db.add(CaseEvent(case_id=case.id, type="created", payload={}))
    db.add(
        ConsentRecord(
            user_id=user.id, purpose="documents.processing", policy_version="1.0"
        )
    )
    db.add(
        Session(
            user_id=user.id,
            token_hash=uuid.uuid4().hex,
            expires_at=utcnow() + timedelta(hours=1),
        )
    )
    db.add(
        Credential(
            user_id=user.id,
            credential_id=f"credential-{email}",
            public_key="public-key",
        )
    )
    label = label.upper()
    db.add(
        PilotInvite(
            label=label,
            token_hash=uuid.uuid4().hex,
            expires_at=utcnow() + timedelta(minutes=15),
            consumed_at=utcnow(),
            user_id=user.id,
        )
    )
    # A re-issued but not yet consumed invite has no user_id. It must still go
    # with the account it was issued for, or it could create a new one.
    db.add(
        PilotInvite(
            label=label,
            token_hash=uuid.uuid4().hex,
            expires_at=utcnow() + timedelta(minutes=15),
        )
    )
    db.add(
        AuditEvent(
            actor_user_id=user.id,
            action="identity.signed_in",
            resource_type="user",
            resource_id=str(user.id),
        )
    )
    await db.commit()
    return user


async def _count(db, model, **where) -> int:
    statement = select(func.count()).select_from(model)
    for column, value in where.items():
        statement = statement.where(getattr(model, column) == value)
    return int((await db.execute(statement)).scalar_one())


async def test_wipe_deletes_every_user_scoped_row_and_blob(tmp_path: Path) -> None:
    storage_root = tmp_path / "vault"
    async with async_session_factory() as db:
        user = await _seed(db, storage_root)
        user_id = user.id

        report = await wipe_participant(db, user_id, storage_root)

    assert isinstance(report, WipeReport)
    assert report.ok
    assert report.blobs_removed == 1
    assert not (storage_root / str(user_id)).exists()
    # The counts a second person re-derives (#144) come from this line.
    assert "storage root:" in "\n".join(report.lines())

    async with async_session_factory() as db:
        for model in (
            User,
            Session,
            Credential,
            PilotInvite,
            Document,
            ExtractedField,
            ProfileValue,
            ApplicationDraft,
            ApplicationCase,
            CaseEvent,
            ConsentRecord,
        ):
            assert await _count(db, model) == 0, model.__name__

        # Read inside the session: using a session after its `async with`
        # exits checks out a connection nobody returns, and the next test's
        # DROP TABLE waits on that transaction forever under Postgres.
        events = (await db.execute(select(AuditEvent))).scalars().all()
        # The session's own row and the deletion that closed it: both kept,
        # both severed. The deletion is what ties a wipe to a session label
        # (retention-policy.md §3).
        assert {event.action for event in events} == {
            "identity.signed_in",
            "account.deleted",
        }
        assert [event.actor_user_id for event in events] == [None, None]
        assert [event.resource_id for event in events] == [str(user_id), str(user_id)]


async def test_wipe_is_idempotent_and_reports_zeros(tmp_path: Path) -> None:
    storage_root = tmp_path / "vault"
    async with async_session_factory() as db:
        user = await _seed(db, storage_root)
        await wipe_participant(db, user.id, storage_root)

        second = await wipe_participant(db, user.id, storage_root)

    assert second.ok
    assert second.blobs_removed == 0
    assert all(count == 0 for count in second.removed.values())
    assert all(count == 0 for count in second.remaining.values())
    # The second run finds no user row, so it writes no second deletion
    # record: one wipe, one `account.deleted`.
    async with async_session_factory() as db:
        events = (await db.execute(select(AuditEvent))).scalars().all()
        assert [event.action for event in events].count("account.deleted") == 1


async def test_wipe_all_removes_each_participant_and_stray_blobs(
    tmp_path: Path,
) -> None:
    storage_root = tmp_path / "vault"
    async with async_session_factory() as db:
        first = await _seed(
            db, storage_root, "pilot+alice@rinavi.test", label="ALICE"
        )
        second = await _seed(
            db, storage_root, "pilot+bob@rinavi.test", label="BOB"
        )
        first_id, second_id = first.id, second.id
        # A directory with no user row is still a participant's documents,
        # for example after a crash mid-wipe.
        stray = storage_root / str(uuid.uuid4())
        stray.mkdir(parents=True)
        (stray / "orphan.bin").write_bytes(b"ciphertext")

        reports = await wipe_all(db, storage_root)

    assert {report.user_id for report in reports} == {str(first_id), str(second_id)}
    assert all(report.ok for report in reports)
    assert list(storage_root.iterdir()) == []


async def test_wipe_of_one_participant_leaves_the_other_untouched(
    tmp_path: Path,
) -> None:
    storage_root = tmp_path / "vault"
    async with async_session_factory() as db:
        alice = await _seed(
            db, storage_root, "pilot+alice@rinavi.test", label="ALICE"
        )
        bob = await _seed(db, storage_root, "pilot+bob@rinavi.test", label="BOB")
        bob_id = bob.id

        await wipe_participant(db, alice.id, storage_root)

        assert await _count(db, User, id=bob_id) == 1
        assert await _count(db, Document, user_id=bob_id) == 1
        assert await _count(db, ConsentRecord, user_id=bob_id) == 1
        assert (storage_root / str(bob_id)).exists()


# The tables a participant's rows live in, read the same way before and after.
_PARTICIPANT_MODELS = (
    User,
    Session,
    Credential,
    PilotInvite,
    Document,
    ExtractedField,
    ProfileValue,
    ApplicationDraft,
    ApplicationCase,
    CaseEvent,
    ConsentRecord,
)


async def _snapshot(db) -> dict[str, int]:
    return {model.__name__: await _count(db, model) for model in _PARTICIPANT_MODELS}


def _fail_after_removing_one_file(monkeypatch: pytest.MonkeyPatch) -> None:
    """A purge that dies part-way: one blob gone, the rest still on disk."""
    import app.modules.identity.wipe as wipe_module

    def broken_rmtree(path, *args, **kwargs):
        first = sorted(Path(path).rglob("*.bin"))[0]
        first.unlink()
        raise OSError("storage unavailable")

    monkeypatch.setattr(wipe_module.shutil, "rmtree", broken_rmtree)


async def test_failed_blob_purge_keeps_every_row_and_writes_no_deletion_record(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # retention-policy.md §3 and the runbook's step 1: blobs go first, so a
    # failed purge must leave the account whole and recoverable, and must not
    # leave behind an `account.deleted` row that says the wipe happened.
    storage_root = tmp_path / "vault"
    async with async_session_factory() as db:
        user = await _seed(db, storage_root)
        user_id = user.id
        (storage_root / str(user_id) / f"{uuid.uuid4()}.bin").write_bytes(b"more")
        before = await _snapshot(db)
        audit_before = (
            await db.execute(select(AuditEvent.action, AuditEvent.actor_user_id))
        ).all()

        _fail_after_removing_one_file(monkeypatch)
        with pytest.raises(OSError, match="storage unavailable"):
            await wipe_participant(db, user_id, storage_root)

    async with async_session_factory() as db:
        assert await _snapshot(db) == before
        assert all(count > 0 for count in before.values()), before
        # No deletion record, and the existing audit row still names the actor:
        # severing is part of a *completed* wipe only.
        audit_after = (
            await db.execute(select(AuditEvent.action, AuditEvent.actor_user_id))
        ).all()
        assert audit_after == audit_before
        assert "account.deleted" not in {action for action, _ in audit_after}
        assert all(actor == user_id for _, actor in audit_after)
    # The directory is still there (one blob already gone): the rows and the
    # blobs now disagree, which is exactly why the operator retries instead of
    # deleting the folder by hand.
    assert (storage_root / str(user_id)).exists()
    assert len(list((storage_root / str(user_id)).glob("*.bin"))) == 1


async def test_retry_after_a_failed_purge_removes_everything_and_the_verifier_agrees(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    storage_root = tmp_path / "vault"
    async with async_session_factory() as db:
        user = await _seed(db, storage_root)
        user_id = user.id
        (storage_root / str(user_id) / f"{uuid.uuid4()}.bin").write_bytes(b"more")

        _fail_after_removing_one_file(monkeypatch)
        with pytest.raises(OSError):
            await wipe_participant(db, user_id, storage_root)
        # The independent verifier must see the failure for what it is.
        failed = await verify_participant(db, user_id, storage_root, label="P07")
        assert not failed.ok
        assert failed.counts["users"] == 1
        assert failed.counts["pilot_invites"] == 2
        assert len(failed.blobs) == 1

        monkeypatch.undo()
        report = await wipe_participant(db, user_id, storage_root)
        assert report.ok
        # Only the blob the failed attempt did not reach is left to remove.
        assert report.blobs_removed == 1
        assert report.removed["users"] == 1
        assert report.removed["pilot_invites"] == 2

        clean = await verify_participant(db, user_id, storage_root, label="P07")

    assert clean.ok, clean.survivors
    assert clean.blobs == []
    assert not (storage_root / str(user_id)).exists()
    async with async_session_factory() as db:
        assert set((await _snapshot(db)).values()) == {0}
        events = (await db.execute(select(AuditEvent))).scalars().all()
        # Exactly one deletion record, written by the attempt that succeeded.
        assert [event.action for event in events].count("account.deleted") == 1
        assert all(event.actor_user_id is None for event in events)


async def test_failed_purge_of_one_participant_leaves_the_other_untouched(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    storage_root = tmp_path / "vault"
    async with async_session_factory() as db:
        alice = await _seed(db, storage_root, "pilot+alice@rinavi.test", label="ALICE")
        bob = await _seed(db, storage_root, "pilot+bob@rinavi.test", label="BOB")
        alice_id, bob_id = alice.id, bob.id
        _fail_after_removing_one_file(monkeypatch)
        with pytest.raises(OSError):
            await wipe_participant(db, alice_id, storage_root)

        assert await _count(db, User) == 2
        assert await _count(db, Document, user_id=bob_id) == 1
        assert await _count(db, Session, user_id=bob_id) == 1
        assert len(list((storage_root / str(bob_id)).glob("*.bin"))) == 1


def _load_script():
    path = Path(__file__).resolve().parents[3] / "scripts" / "wipe_session.py"
    spec = importlib.util.spec_from_file_location("wipe_session", path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_command_refuses_to_run_without_a_target() -> None:
    script = _load_script()
    with pytest.raises(SystemExit):
        script._parse_args([])


def test_command_rejects_a_user_that_is_not_a_uuid() -> None:
    script = _load_script()
    with pytest.raises(SystemExit):
        script._parse_args(["--user", "citizen@example.com"])


def test_command_accepts_a_uuid_or_all() -> None:
    script = _load_script()
    user_id = uuid.uuid4()
    assert script._parse_args(["--user", str(user_id)]).user == user_id
    assert script._parse_args(["--all"]).all is True
    with pytest.raises(SystemExit):
        script._parse_args(["--user", str(user_id), "--all"])


def test_command_reports_a_storage_failure_without_a_traceback(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    # A purge that cannot unlink a blob raises OSError. The operator reading
    # runbook section 5 needs the next step, not a Python traceback, and the
    # message names the error class only, as the account route's log does.
    script = _load_script()
    user_id = uuid.uuid4()

    async def storage_fault(_args) -> int:
        raise PermissionError(13, "Operation not permitted", f"/vault/{user_id}")

    monkeypatch.setattr(script, "_run", storage_fault)

    assert script.main(["--user", str(user_id)]) == 1

    captured = capsys.readouterr()
    assert "wipe failed: storage error (PermissionError)" in captured.err
    assert "retry once" in captured.err
    assert "Traceback" not in captured.err
    assert str(user_id) not in captured.err
