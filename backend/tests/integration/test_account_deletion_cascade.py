"""Deleting an account through the route erases every row the account owns.

`test_deletion.py` seeds only a user, a session and one consent, and the wipe
tests call `wipe_participant` directly. Neither proves what a participant gets
from the Delete my account button: documents, extracted fields, profile values,
drafts, cases and their events gone, the stored file gone, nothing of anyone
else touched, and an audit trail that holds no personal data. This test walks
the real route over a full synthetic journey and compares every table.
"""

import datetime as dt
import uuid
from pathlib import Path

from sqlalchemy import func, select, text

from app.core.config import get_settings
from app.core.db import Base, async_session_factory
from app.modules.audit.models import AuditEvent
from app.modules.identity.models import Credential, PilotInvite
from tests.journeys import API, Journey, make_client, seed_journey

# Not user data: the audit trail is kept on purpose (its actor link is severed).
KEPT_ON_PURPOSE = {"audit_events"}
# Rows these tables hold can only be created outside the public API in tests.
SEEDED_DIRECTLY = {"credentials", "pilot_invites"}


async def table_counts() -> dict[str, int]:
    counts: dict[str, int] = {}
    async with async_session_factory() as db:
        for name in sorted(Base.metadata.tables):
            result = await db.execute(select(func.count()).select_from(text(name)))
            counts[name] = result.scalar_one()
    return counts


async def add_passkey_and_invite(user_id: str, tag: str) -> None:
    async with async_session_factory() as db:
        db.add(
            Credential(
                user_id=uuid.UUID(user_id),
                credential_id=f"cred-{tag}",
                public_key="key",
            )
        )
        db.add(
            PilotInvite(
                label=tag.upper(),
                token_hash=uuid.uuid4().hex + uuid.uuid4().hex,
                expires_at=dt.datetime.now(dt.UTC).replace(tzinfo=None) + dt.timedelta(minutes=15),
                consumed_at=dt.datetime.now(dt.UTC).replace(tzinfo=None),
                user_id=uuid.UUID(user_id),
            )
        )
        await db.commit()


def blob_directory(user_id: str) -> Path:
    return Path(get_settings().storage_dir) / user_id


async def test_route_deletion_erases_every_owned_row_and_file_and_nothing_else() -> None:
    async with make_client() as bystander, make_client() as leaver:
        kept = await seed_journey(bystander, "bystander")
        await add_passkey_and_invite(kept.user_id, "bystander")
        before_leaver = await table_counts()

        gone = await seed_journey(leaver, "leaver")
        await add_passkey_and_invite(gone.user_id, "leaver")
        seeded = await table_counts()

        # Guard: every table must be touched by the journey, or this test would
        # pass for a table it never looked at. A new table has to be seeded
        # here (or named in KEPT_ON_PURPOSE with a reason).
        for name, rows in seeded.items():
            assert rows > before_leaver[name] or name in SEEDED_DIRECTLY, name
            assert rows > 0, f"{name} is empty after seeding: extend seed_journey"
        assert blob_directory(gone.user_id).is_dir()
        assert blob_directory(kept.user_id).is_dir()

        deleted = await leaver.delete(f"{API}/auth/account")
        assert deleted.status_code == 204

        # The citizen's own session is over...
        assert (await leaver.get(f"{API}/auth/me")).status_code == 401
        # ...and the bystander's is not.
        me = await bystander.get(f"{API}/auth/me")
        assert me.status_code == 200
        assert me.json()["email"] == kept.email

    after = await table_counts()
    # Every table except the audit trail is back to exactly what it held for the
    # bystander alone: the leaver left no row behind, the bystander lost none.
    for name in after:
        if name in KEPT_ON_PURPOSE:
            continue
        assert after[name] == before_leaver[name], name

    assert not blob_directory(gone.user_id).exists()
    assert len(list(blob_directory(kept.user_id).glob("*.bin"))) == 2


async def test_the_audit_trail_survives_deletion_without_personal_data() -> None:
    async with make_client() as client:
        journey: Journey = await seed_journey(client, "audited")
        assert (await client.delete(f"{API}/auth/account")).status_code == 204

    async with async_session_factory() as db:
        events = (await db.execute(select(AuditEvent))).scalars().all()

    actions = {event.action for event in events}
    assert "account.deleted" in actions
    assert any(action.startswith("document.") for action in actions)
    # The record outlives the account but no longer points at anyone.
    assert all(event.actor_user_id is None for event in events)

    # Nothing the citizen typed, uploaded or was given appears in any event.
    stored = " ".join(f"{event.action} {event.resource_type} {event.details!r}" for event in events)
    leaked = [marker for marker in journey.markers if marker in stored]
    assert leaked == []
    assert "SPECIMEN" not in stored
