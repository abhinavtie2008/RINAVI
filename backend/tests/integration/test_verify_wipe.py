"""The independent read-back of the between-session wipe (#144).

The wipe's own tests prove it reports zero. These prove a second, separate set
of queries agrees - and that the verifier fails, naming the survivor, when a
row or a blob is put back.
"""

import importlib.util
import uuid
from datetime import timedelta
from pathlib import Path

import pytest

from app.core.db import async_session_factory
from app.modules.applications.models import ApplicationDraft
from app.modules.audit.models import AuditEvent
from app.modules.consent.models import ConsentRecord
from app.modules.documents.models import ExtractedField
from app.modules.identity.models import Credential, PilotInvite, Session, User, utcnow
from app.modules.identity.wipe import wipe_participant
from app.modules.identity.wipe_verify import verify_participant
from app.modules.locker.models import ApplicationCase, CaseEvent
from app.modules.profile.models import ProfileValue
from app.modules.vault.models import Document


async def _seed(
    db,
    storage_root: Path,
    email: str = "pilot+p07@rinavi.test",
    label: str = "P07",
) -> User:
    """One synthetic participant with a row in every user-scoped table, plus a blob."""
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
        ConsentRecord(user_id=user.id, purpose="documents.processing", policy_version="1.0")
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
    # The label-scoped invite a re-issue leaves behind has no user_id.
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


async def test_verifier_passes_after_the_wipe(tmp_path: Path) -> None:
    storage_root = tmp_path / "vault"
    async with async_session_factory() as db:
        user = await _seed(db, storage_root)
        user_id = user.id

        await wipe_participant(db, user_id, storage_root)
        report = await verify_participant(db, user_id, storage_root)

    assert report.ok
    assert all(count == 0 for count in report.counts.values()), report.counts
    assert report.blobs == []
    # The seeded audit row survives, severed from the deleted account. The
    # wipe also records its own account.deleted row before severing, so the
    # count is at least the seeded one rather than exactly it.
    assert report.audit_severed >= 1
    assert report.audit_referencing_user == 0
    lines = "\n".join(report.lines())
    assert "counts:" in lines
    assert "verdict: clean" in lines


async def test_verifier_names_an_unconsumed_invite_for_the_label(
    tmp_path: Path,
) -> None:
    storage_root = tmp_path / "vault"
    async with async_session_factory() as db:
        user = await _seed(db, storage_root)
        user_id = user.id
        await wipe_participant(db, user_id, storage_root)

        db.add(
            PilotInvite(
                label="P07",
                token_hash=uuid.uuid4().hex,
                expires_at=utcnow() + timedelta(minutes=15),
            )
        )
        await db.commit()

        report = await verify_participant(db, user_id, storage_root, label="p07")

    assert not report.ok
    assert report.counts["pilot_invites"] == 1
    assert any("pilot_invites=1" in line for line in report.lines())


async def test_verifier_names_a_row_that_survives(tmp_path: Path) -> None:
    storage_root = tmp_path / "vault"
    async with async_session_factory() as db:
        user = await _seed(db, storage_root)
        user_id = user.id
        await wipe_participant(db, user_id, storage_root)

        # Put one row back: the account itself.
        db.add(User(id=user_id, email="restored@example.com", display_name="restored"))
        await db.commit()

        report = await verify_participant(db, user_id, storage_root)

    assert not report.ok
    assert report.counts["users"] == 1
    assert any("users=1" in line for line in report.lines())
    assert "verdict: INCOMPLETE" in "\n".join(report.lines())


async def test_verifier_names_a_blob_that_survives(tmp_path: Path) -> None:
    storage_root = tmp_path / "vault"
    async with async_session_factory() as db:
        user = await _seed(db, storage_root)
        user_id = user.id
        await wipe_participant(db, user_id, storage_root)

        directory = storage_root / str(user_id)
        directory.mkdir(parents=True)
        (directory / "left-behind.bin").write_bytes(b"ciphertext")

        report = await verify_participant(db, user_id, storage_root)

    assert not report.ok
    assert report.blobs == [f"{user_id}/left-behind.bin"]
    assert "blobs: 1" in "\n".join(report.lines())
    assert "verdict: INCOMPLETE" in "\n".join(report.lines())


def _load_script():
    path = Path(__file__).resolve().parents[3] / "scripts" / "verify_wipe.py"
    spec = importlib.util.spec_from_file_location("verify_wipe", path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_command_requires_a_user() -> None:
    script = _load_script()
    with pytest.raises(SystemExit):
        script._parse_args([])


def test_command_rejects_a_user_that_is_not_a_uuid() -> None:
    script = _load_script()
    with pytest.raises(SystemExit):
        script._parse_args(["--user", "citizen@example.com"])


def test_command_accepts_a_uuid_and_an_optional_storage_dir() -> None:
    script = _load_script()
    user_id = uuid.uuid4()
    args = script._parse_args(["--user", str(user_id), "--storage-dir", "/srv/vault"])
    assert args.user == user_id
    assert args.storage_dir == "/srv/vault"
