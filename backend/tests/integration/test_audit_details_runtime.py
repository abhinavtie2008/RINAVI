"""emit_audit stores only allowlisted keys, still records the event, and logs key names only."""

import logging
import uuid

from sqlalchemy import select

from app.core.db import async_session_factory
from app.modules.audit.models import AuditEvent
from app.modules.audit.service import emit_audit


async def _emit(action: str, details: dict) -> AuditEvent:
    async with async_session_factory() as db:
        event = await emit_audit(
            db,
            actor_user_id=None,
            action=action,
            resource_type="test",
            resource_id=str(uuid.uuid4()),
            details=details,
        )
        await db.commit()
        return (await db.execute(select(AuditEvent).where(AuditEvent.id == event.id))).scalar_one()


async def test_an_unlisted_key_is_not_stored(caplog) -> None:
    with caplog.at_level(logging.WARNING, logger="app.modules.audit.service"):
        stored = await _emit(
            "consent.granted", {"purpose": "profile.storage", "free_text": "secret-looking-value"}
        )

    assert stored.details == {"purpose": "profile.storage"}
    assert "free_text" in caplog.text
    assert "secret-looking-value" not in caplog.text


async def test_an_unlisted_action_is_still_recorded_without_details(caplog) -> None:
    with caplog.at_level(logging.WARNING, logger="app.modules.audit.service"):
        stored = await _emit("made.up_action", {"anything": "x"})

    assert stored.action == "made.up_action"
    assert stored.details == {}
    assert "not listed" in caplog.text
