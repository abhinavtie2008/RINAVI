"""Independent read-back of a between-session wipe (#144).

`wipe.py` reads its own work back, which proves the code agrees with itself.
This module is the second pair of eyes: after the wipe it opens the same
database and storage root and counts, table by table, what is left.

It deliberately shares no query with `wipe.py`. A verifier that copied the
wipe's scoping would be wrong in the same places, and the point of #144 is that
someone who did not write the wipe can check it.

The counts are the contract: `scripts/verify_wipe.py` prints every one of them
so the operator can paste the output into the session log.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.applications.models import ApplicationDraft
from app.modules.audit.models import AuditEvent
from app.modules.consent.models import ConsentRecord
from app.modules.documents.models import ExtractedField
from app.modules.identity.models import Credential, PilotInvite, Session, User
from app.modules.identity.service import normalize_pilot_label
from app.modules.locker.models import ApplicationCase, CaseEvent
from app.modules.profile.models import ProfileValue
from app.modules.vault.models import Document

# Enough to identify the survivors without pasting a directory listing into the
# session log.
MAX_LISTED_BLOBS = 5


@dataclass(frozen=True)
class VerifyReport:
    """Every count the verifier read, and the files it found."""

    user_id: str
    storage_root: str
    counts: dict[str, int]
    blobs: list[str]
    audit_severed: int
    audit_referencing_user: int

    @property
    def ok(self) -> bool:
        return not any(self.counts.values()) and not self.blobs

    @property
    def survivors(self) -> list[str]:
        named = [f"{name}={count}" for name, count in self.counts.items() if count]
        if self.blobs:
            named.append(f"blobs={len(self.blobs)}")
        return named

    def lines(self) -> list[str]:
        counts = " ".join(f"{name}={count}" for name, count in self.counts.items())
        listed = (
            f"blobs: {len(self.blobs)} ({', '.join(self.blobs)})"
            if self.blobs
            else "blobs: 0"
        )
        verdict = (
            "verdict: clean"
            if self.ok
            else f"verdict: INCOMPLETE - surviving {', '.join(self.survivors)}"
        )
        return [
            f"user: {self.user_id}",
            f"storage root: {self.storage_root}",
            f"counts: {counts}",
            listed,
            f"audit: severed={self.audit_severed} referencing_user={self.audit_referencing_user}",
            verdict,
        ]


async def _count(db: AsyncSession, statement: Any) -> int:
    return int((await db.execute(statement)).scalar_one())


def _user_blobs(root: Path, user_id: uuid.UUID) -> list[str]:
    directory = root / str(user_id)
    if not directory.exists():
        return []
    # POSIX separators in the output: the same report line on the Linux host and
    # a Windows development machine.
    return sorted(
        child.relative_to(root).as_posix()
        for child in directory.rglob("*")
        if child.is_file()
    )


async def verify_participant(
    db: AsyncSession,
    user_id: uuid.UUID,
    storage_root: Path,
    *,
    label: str | None = None,
) -> VerifyReport:
    """Count what the wipe should have removed for one participant.

    Pass the session label as well when it is known: an unconsumed invite has
    no user_id and is scoped only by label, so a user-only read-back would miss
    it.
    """
    root = Path(storage_root)
    blobs = _user_blobs(root, user_id)
    invite_filters = [PilotInvite.user_id == user_id]
    if label is not None:
        invite_filters.append(PilotInvite.label == normalize_pilot_label(label))

    document_ids = select(Document.id).where(Document.user_id == user_id)
    case_ids = select(ApplicationCase.id).where(ApplicationCase.user_id == user_id)

    counts = {
        "users": await _count(
            db, select(func.count()).select_from(User).where(User.id == user_id)
        ),
        "sessions": await _count(
            db, select(func.count()).select_from(Session).where(Session.user_id == user_id)
        ),
        "credentials": await _count(
            db,
            select(func.count())
            .select_from(Credential)
            .where(Credential.user_id == user_id),
        ),
        "pilot_invites": await _count(
            db,
            select(func.count()).select_from(PilotInvite).where(or_(*invite_filters)),
        ),
        "consent_records": await _count(
            db,
            select(func.count())
            .select_from(ConsentRecord)
            .where(ConsentRecord.user_id == user_id),
        ),
        "documents": await _count(
            db, select(func.count()).select_from(Document).where(Document.user_id == user_id)
        ),
        # Fields are scoped through their document. An orphan row (a field whose
        # document is gone) is counted separately: after the wipe there must be
        # no document left for the user, so a leftover field would otherwise
        # look like zero.
        "extracted_fields": await _count(
            db,
            select(func.count())
            .select_from(ExtractedField)
            .where(ExtractedField.document_id.in_(document_ids)),
        ),
        "extracted_fields_orphaned": await _count(
            db,
            select(func.count())
            .select_from(ExtractedField)
            .where(ExtractedField.document_id.not_in(select(Document.id))),
        ),
        "profile_values": await _count(
            db,
            select(func.count())
            .select_from(ProfileValue)
            .where(ProfileValue.user_id == user_id),
        ),
        "application_drafts": await _count(
            db,
            select(func.count())
            .select_from(ApplicationDraft)
            .where(ApplicationDraft.user_id == user_id),
        ),
        "application_cases": await _count(
            db,
            select(func.count())
            .select_from(ApplicationCase)
            .where(ApplicationCase.user_id == user_id),
        ),
        "case_events": await _count(
            db,
            select(func.count())
            .select_from(CaseEvent)
            .where(CaseEvent.case_id.in_(case_ids)),
        ),
        "case_events_orphaned": await _count(
            db,
            select(func.count())
            .select_from(CaseEvent)
            .where(CaseEvent.case_id.not_in(select(ApplicationCase.id))),
        ),
    }

    # Audit rows survive the wipe, severed from the person. `severed` is
    # evidence, not a pass condition; a row that still names the user is a
    # failure, because the account no longer exists to justify it.
    audit_severed = await _count(
        db,
        select(func.count())
        .select_from(AuditEvent)
        .where(AuditEvent.actor_user_id.is_(None)),
    )
    audit_referencing_user = await _count(
        db,
        select(func.count())
        .select_from(AuditEvent)
        .where(AuditEvent.actor_user_id == user_id),
    )

    return VerifyReport(
        user_id=str(user_id),
        storage_root=str(root),
        counts=counts,
        blobs=blobs[:MAX_LISTED_BLOBS],
        audit_severed=audit_severed,
        audit_referencing_user=audit_referencing_user,
    )
