import logging
import uuid
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.redaction import redact
from app.modules.audit.details import ALLOWED_DETAILS, split_details
from app.modules.audit.models import AuditEvent

logger = logging.getLogger(__name__)


async def emit_audit(
    db: AsyncSession,
    *,
    actor_user_id: uuid.UUID | None,
    action: str,
    resource_type: str,
    resource_id: str,
    details: dict[str, Any] | None = None,
) -> AuditEvent:
    kept, refused = split_details(action, details)
    if refused:
        # Key names only, never values. The event itself is still recorded.
        known = action in ALLOWED_DETAILS
        logger.warning(
            "audit action %s: dropped detail keys not in the allowlist (%s)%s",
            action,
            ", ".join(refused),
            "" if known else "; the action itself is not listed",
        )
    event = AuditEvent(
        actor_user_id=actor_user_id,
        action=action,
        resource_type=resource_type,
        resource_id=resource_id,
        details=redact(kept),
    )
    db.add(event)
    await db.flush()
    return event
