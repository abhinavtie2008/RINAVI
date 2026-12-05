"""The pilot's between-session wipe (#126).

The retention policy is settled (docs/compliance/retention-policy.md §3, "The
between-session wipe (pilot)"): the wipe **is** account deletion. This module
implements that paragraph and does not decide it again.

Three consequences shape the code:

- **Blobs go first.** Account deletion purges the vault directory before the
  rows, so a failed unlink aborts with nothing deleted and retrying is the
  recovery path. Ciphertext whose row is gone would be invisible garbage.
- **Audit rows survive, severed.** They are the only evidence a session ran, so
  they are kept with `actor_user_id` NULL. `details` never held content.
- **Invites go with the label, not just the user row.** An unconsumed invite
  has no `user_id`, so it is deleted by label; otherwise the link would create
  a fresh account after the wipe.
- **The wipe records itself.** It writes the same `account.deleted` event
  `DELETE /auth/account` writes, so the database holds the deletion and not
  only the sessions it ended.

After committing the deletes, every count is read back rather than trusted: a
wipe that prints zeros without checking is not evidence. A non-zero remainder
raises `WipeVerificationError`, so a partial wipe cannot pass as complete.
"""

import asyncio
import shutil
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any, cast

from sqlalchemy import CursorResult, Delete, Select, delete, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.applications.models import ApplicationDraft
from app.modules.audit.models import AuditEvent
from app.modules.audit.service import emit_audit
from app.modules.consent.models import ConsentRecord
from app.modules.documents.models import ExtractedField
from app.modules.identity.models import Credential, PilotInvite, Session, User
from app.modules.identity.service import pilot_label_from_email
from app.modules.locker.models import ApplicationCase, CaseEvent
from app.modules.profile.models import ProfileValue
from app.modules.vault.models import Document


class WipeVerificationError(RuntimeError):
    """Rows or blobs for the participant survived the wipe."""


@dataclass(frozen=True)
class WipeReport:
    """What was removed and what the read-back found.

    `removed` is keyed by table name so the counts are stable enough for a
    second person (#144) to re-derive them with their own queries.
    """

    user_id: str
    storage_root: str
    removed: dict[str, int]
    remaining: dict[str, int]
    blobs_removed: int
    blobs_remaining: int
    audit_severed: int
    audit_remaining: int

    @property
    def ok(self) -> bool:
        return not any(self.remaining.values()) and self.blobs_remaining == 0

    def lines(self) -> list[str]:
        removed = " ".join(f"{table}={count}" for table, count in self.removed.items())
        remaining = " ".join(
            f"{table}={count}" for table, count in self.remaining.items()
        )
        return [
            f"user: {self.user_id}",
            f"storage root: {self.storage_root}",
            f"removed: {removed}",
            f"blobs: removed={self.blobs_removed} remaining={self.blobs_remaining}",
            f"audit: severed={self.audit_severed} remaining={self.audit_remaining}",
            f"read back: {remaining}",
            f"wipe: {'ok' if self.ok else 'INCOMPLETE'}",
        ]


def _user_dir(storage_root: Path, user_id: uuid.UUID) -> Path:
    # The same layout LocalDiskStorage writes: <root>/<user_id>/<document_id>.bin.
    return storage_root / str(user_id)


def _count_files(path: Path) -> int:
    if not path.exists():
        return 0
    return sum(1 for child in path.rglob("*") if child.is_file())


async def _delete(
    db: AsyncSession,
    removed: dict[str, int],
    table: str,
    statement: Delete,
) -> None:
    result = cast("CursorResult[Any]", await db.execute(statement))
    removed[table] = int(result.rowcount or 0)


async def _count_where(db: AsyncSession, statement: Select[Any]) -> int:
    return int((await db.execute(statement)).scalar_one())


async def _count_in(
    db: AsyncSession, column: Any, values: list[uuid.UUID]
) -> int:
    # An empty list is a real answer (nothing can match) and must not turn into
    # a query: SQLAlchemy renders `IN ()` differently across dialects.
    if not values:
        return 0
    return await _count_where(
        db, select(func.count()).select_from(column.table).where(column.in_(values))
    )


async def wipe_participant(
    db: AsyncSession, user_id: uuid.UUID, storage_root: Path
) -> WipeReport:
    """Delete one participant's account, rows and blobs; keep audit severed.

    Safe to run twice: the second run removes nothing and raises nothing.
    """
    root = Path(storage_root)
    user = await db.get(User, user_id)

    # 1. Blobs first. If this fails, the exception aborts before any row is
    #    deleted, which is the policy's recovery path (retry).
    directory = _user_dir(root, user_id)
    blobs_removed = await asyncio.to_thread(_count_files, directory)
    if await asyncio.to_thread(directory.exists):
        await asyncio.to_thread(shutil.rmtree, directory)
    blobs_remaining = await asyncio.to_thread(_count_files, directory)

    # 2. Collect the child ids first: once the parents are gone, a join can no
    #    longer find the children to count them.
    document_ids = list(
        (await db.execute(select(Document.id).where(Document.user_id == user_id)))
        .scalars()
        .all()
    )
    case_ids = list(
        (
            await db.execute(
                select(ApplicationCase.id).where(ApplicationCase.user_id == user_id)
            )
        )
        .scalars()
        .all()
    )

    removed: dict[str, int] = {}

    if case_ids:
        await _delete(
            db,
            removed,
            "case_events",
            delete(CaseEvent).where(CaseEvent.case_id.in_(case_ids)),
        )
    else:
        removed["case_events"] = 0
    await _delete(
        db,
        removed,
        "application_cases",
        delete(ApplicationCase).where(ApplicationCase.user_id == user_id),
    )
    await _delete(
        db,
        removed,
        "application_drafts",
        delete(ApplicationDraft).where(ApplicationDraft.user_id == user_id),
    )
    await _delete(
        db,
        removed,
        "profile_values",
        delete(ProfileValue).where(ProfileValue.user_id == user_id),
    )
    if document_ids:
        await _delete(
            db,
            removed,
            "extracted_fields",
            delete(ExtractedField).where(ExtractedField.document_id.in_(document_ids)),
        )
    else:
        removed["extracted_fields"] = 0
    await _delete(
        db,
        removed,
        "documents",
        delete(Document).where(Document.user_id == user_id),
    )
    await _delete(
        db,
        removed,
        "consent_records",
        delete(ConsentRecord).where(ConsentRecord.user_id == user_id),
    )
    await _delete(
        db, removed, "sessions", delete(Session).where(Session.user_id == user_id)
    )
    await _delete(
        db, removed, "credentials", delete(Credential).where(Credential.user_id == user_id)
    )
    pilot_label = pilot_label_from_email(user.email) if user is not None else None
    invite_filters = [PilotInvite.user_id == user_id]
    if pilot_label is not None:
        # An invite issued but not yet consumed has no user_id. It is still
        # scoped to this label, so the wipe must remove it too; otherwise the
        # link would create a fresh account after the wipe.
        invite_filters.append(PilotInvite.label == pilot_label)
    await _delete(
        db,
        removed,
        "pilot_invites",
        delete(PilotInvite).where(or_(*invite_filters)),
    )

    # 3. The person has to exist for the rows below to name them: an actor
    # FK cannot be written once the user row is gone, and the wipe is safe to
    # run twice, so a second run finds no such row and records nothing.
    exists = user is not None

    # Audit rows are kept; only the link to the person is severed. The
    # deletion itself is recorded first, the way DELETE /auth/account records
    # it: retention-policy.md §3 keeps `account.deleted` with a NULL actor
    # and calls it what ties a wipe to a session label, so a wipe that left
    # no such row would keep the evidence of every earlier session and none
    # of the wipe itself. The actor FK is SET NULL, so the delete below
    # severs it exactly as the route's event is severed. `details` stays
    # empty: the route carries the email, and nothing here needs it.
    if exists:
        await emit_audit(
            db,
            actor_user_id=user_id,
            action="account.deleted",
            resource_type="user",
            resource_id=str(user_id),
            details={},
        )
    severed = cast(
        "CursorResult[Any]",
        await db.execute(
            update(AuditEvent)
            .where(AuditEvent.actor_user_id == user_id)
            .values(actor_user_id=None)
        ),
    )
    audit_severed = int(severed.rowcount or 0)

    await _delete(db, removed, "users", delete(User).where(User.id == user_id))

    # Commit before reading back so the counts describe stored state.
    await db.commit()

    # 4. Read back, never trust the unlink.
    remaining = {
        "documents": await _count_where(
            db, select(func.count()).select_from(Document).where(Document.user_id == user_id)
        ),
        "extracted_fields": await _count_in(
            db, ExtractedField.document_id, document_ids
        ),
        "profile_values": await _count_where(
            db,
            select(func.count())
            .select_from(ProfileValue)
            .where(ProfileValue.user_id == user_id),
        ),
        "application_drafts": await _count_where(
            db,
            select(func.count())
            .select_from(ApplicationDraft)
            .where(ApplicationDraft.user_id == user_id),
        ),
        "application_cases": await _count_where(
            db,
            select(func.count())
            .select_from(ApplicationCase)
            .where(ApplicationCase.user_id == user_id),
        ),
        "case_events": await _count_in(db, CaseEvent.case_id, case_ids),
        "consent_records": await _count_where(
            db,
            select(func.count())
            .select_from(ConsentRecord)
            .where(ConsentRecord.user_id == user_id),
        ),
        "sessions": await _count_where(
            db, select(func.count()).select_from(Session).where(Session.user_id == user_id)
        ),
        "credentials": await _count_where(
            db,
            select(func.count())
            .select_from(Credential)
            .where(Credential.user_id == user_id),
        ),
        "pilot_invites": await _count_where(
            db,
            select(func.count()).select_from(PilotInvite).where(or_(*invite_filters)),
        ),
        "users": await _count_where(
            db, select(func.count()).select_from(User).where(User.id == user_id)
        ),
    }
    audit_remaining = await _count_where(
        db,
        select(func.count())
        .select_from(AuditEvent)
        .where(AuditEvent.resource_id == str(user_id)),
    )

    report = WipeReport(
        user_id=str(user_id),
        storage_root=str(root),
        removed=removed,
        remaining=remaining,
        blobs_removed=blobs_removed,
        blobs_remaining=blobs_remaining,
        audit_severed=audit_severed,
        audit_remaining=audit_remaining,
    )
    if not report.ok:
        left = ", ".join(f"{table}={n}" for table, n in remaining.items() if n)
        raise WipeVerificationError(
            f"wipe of {user_id} left {'rows or blobs' if left else 'blobs'} behind"
            f"{f': {left}' if left else ''}; audit rows kept: {audit_remaining}"
        )
    return report


async def wipe_all(db: AsyncSession, storage_root: Path) -> list[WipeReport]:
    """Wipe every participant, then anything else left under the storage root."""
    root = Path(storage_root)
    user_ids = list(
        (await db.execute(select(User.id).order_by(User.id))).scalars().all()
    )
    reports = [await wipe_participant(db, user_id, root) for user_id in user_ids]
    # A directory with no user row is still a participant's documents (for
    # example after a crash mid-wipe); account deletion owns the whole root.
    if await asyncio.to_thread(root.exists):
        for entry in await asyncio.to_thread(lambda: list(root.iterdir())):
            if await asyncio.to_thread(entry.is_dir):
                await asyncio.to_thread(shutil.rmtree, entry)
            else:
                await asyncio.to_thread(entry.unlink)
    # Close-out removes every invite, including an unconsumed one with no user
    # row. The table itself is dropped at retirement.
    await db.execute(delete(PilotInvite))
    await db.commit()
    return reports
