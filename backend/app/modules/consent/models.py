import uuid
from datetime import datetime

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, String, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.modules.consent.purposes import CONSENT_PURPOSES
from app.modules.identity.models import utcnow

# `consent_records` is the table a compliance reviewer reads as consent
# evidence, so the database refuses a purpose the product never offered rather
# than trusting the API alone: a direct write, a backfill or a future importer
# could otherwise store a string no guard will ever match (every check is
# `WHERE purpose = :p`, so it fails closed at runtime). The SQL is derived
# from CONSENT_PURPOSES so there is one source of truth; the migration pins
# the same four values, so a fifth purpose without a new migration fails
# `alembic check` in CI instead of silently reaching a database.
PURPOSE_CHECK_SQL = "purpose IN (" + ", ".join(f"'{p}'" for p in CONSENT_PURPOSES) + ")"


class ConsentRecord(Base):
    __tablename__ = "consent_records"
    __table_args__ = (
        CheckConstraint(PURPOSE_CHECK_SQL, name="ck_consent_records_purpose"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    purpose: Mapped[str] = mapped_column(String(80), index=True)
    policy_version: Mapped[str] = mapped_column(String(20))
    granted_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    withdrawn_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
