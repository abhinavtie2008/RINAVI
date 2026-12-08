"""One retention pass: remove what nothing will ever use again.

Three things pile up without anyone asking for them (docs/compliance/
retention-policy.md §4-§5): dead session rows, pilot invites that were never
used, and blob files whose database row is gone. This runs all three, each
counted, with `dry_run` reporting the same numbers and deleting nothing.

What it will not touch, on purpose:

* a live session, an invite that was used (it links a pilot label to its
  synthetic account and goes with that account), any account or document row;
* audit events, unless the caller passes `audit_older_than`. How long the
  security record is kept is an owner decision (retention-policy §5), so the
  default is that this never deletes it;
* a blob that has a row, a file that is not `<user uuid>/<document uuid>.bin`,
  and anything younger than the grace period (an upload writes the file
  before its row commits, so a brand-new file with no row is an upload in
  flight, not an orphan).

A document row whose file is missing is only counted: removing it would be a
decision about a citizen's record that this command does not get to make.
"""

from dataclasses import dataclass
from datetime import datetime, timedelta
from pathlib import Path

from sqlalchemy import delete, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.audit.models import AuditEvent
from app.modules.audit.service import emit_audit
from app.modules.identity.models import PilotInvite, utcnow
from app.modules.identity.sweep import SweepReport, sweep_sessions
from app.modules.retention.blobs import DEFAULT_BLOB_GRACE, BlobReport, scan_blobs
from app.modules.vault.models import Document


@dataclass(frozen=True)
class InviteReport:
    revoked: int  # never used, revoked
    expired: int  # never used, never revoked, past expires_at
    dry_run: bool

    @property
    def total(self) -> int:
        return self.revoked + self.expired

    def lines(self) -> list[str]:
        verb = "would delete" if self.dry_run else "deleted"
        return [
            f"pilot invites {verb} (never used): revoked={self.revoked} "
            f"expired={self.expired} total={self.total}",
        ]


@dataclass(frozen=True)
class AuditReport:
    older_than_days: int
    pruned: int
    dry_run: bool

    def lines(self) -> list[str]:
        verb = "would delete" if self.dry_run else "deleted"
        return [f"audit events {verb} (older than {self.older_than_days} days): {self.pruned}"]


@dataclass(frozen=True)
class RetentionReport:
    sessions: SweepReport | None
    invites: InviteReport | None
    blobs: BlobReport | None
    audit: AuditReport | None

    @property
    def failed(self) -> bool:
        return self.blobs is not None and self.blobs.failed > 0

    def lines(self) -> list[str]:
        out: list[str] = []
        for part in (self.sessions, self.invites, self.blobs):
            if part is not None:
                out += part.lines()
        if self.audit is not None:
            out += self.audit.lines()
        else:
            out.append("audit events: untouched")
        return out


async def sweep_invites(
    db: AsyncSession, *, now: datetime | None = None, dry_run: bool = False
) -> InviteReport:
    """Delete pilot invites that can no longer be used and never were."""
    moment = utcnow() if now is None else now
    unused = PilotInvite.consumed_at.is_(None)
    revoked_where = (unused, PilotInvite.revoked_at.is_not(None))
    expired_where = (unused, PilotInvite.revoked_at.is_(None), PilotInvite.expires_at < moment)

    async def count(*conditions) -> int:
        statement = select(func.count()).select_from(PilotInvite)
        for condition in conditions:
            statement = statement.where(condition)
        return int((await db.execute(statement)).scalar_one())

    revoked = await count(*revoked_where)
    expired = await count(*expired_where)
    if not dry_run and revoked + expired:
        await db.execute(
            delete(PilotInvite).where(
                unused,
                or_(PilotInvite.revoked_at.is_not(None), PilotInvite.expires_at < moment),
            )
        )
        await db.commit()
    return InviteReport(revoked=revoked, expired=expired, dry_run=dry_run)


async def sweep_blobs(
    db: AsyncSession,
    root: Path,
    *,
    now: datetime | None = None,
    grace: timedelta = DEFAULT_BLOB_GRACE,
    dry_run: bool = False,
) -> BlobReport:
    """Remove blob files that have no document row, and count the reverse."""
    moment = utcnow() if now is None else now
    rows = await db.execute(select(Document.user_id, Document.id))
    known = {(str(user_id), str(document_id)) for user_id, document_id in rows}
    return scan_blobs(root, known, now=moment, grace=grace, dry_run=dry_run)


async def prune_audit(
    db: AsyncSession,
    *,
    older_than: timedelta,
    now: datetime | None = None,
    dry_run: bool = False,
) -> AuditReport:
    """Delete audit events older than the cutoff, and leave one event saying so."""
    if older_than < timedelta(days=1):
        raise ValueError("audit retention must be at least one day")
    moment = utcnow() if now is None else now
    cutoff = moment - older_than
    count = int(
        (
            await db.execute(
                select(func.count()).select_from(AuditEvent).where(AuditEvent.created_at < cutoff)
            )
        ).scalar_one()
    )
    if not dry_run and count:
        await db.execute(delete(AuditEvent).where(AuditEvent.created_at < cutoff))
        await emit_audit(
            db,
            actor_user_id=None,
            action="retention.audit_pruned",
            resource_type="audit_events",
            resource_id="retention",
            details={"deleted": count, "older_than_days": older_than.days},
        )
        await db.commit()
    return AuditReport(older_than_days=older_than.days, pruned=count, dry_run=dry_run)


async def run_retention(
    db: AsyncSession,
    storage_root: Path,
    *,
    now: datetime | None = None,
    dry_run: bool = False,
    blob_grace: timedelta = DEFAULT_BLOB_GRACE,
    audit_older_than: timedelta | None = None,
    only: frozenset[str] | None = None,
) -> RetentionReport:
    """Run the selected steps (all three by default) and return what each did."""
    moment = utcnow() if now is None else now

    def wanted(name: str) -> bool:
        return only is None or name in only

    return RetentionReport(
        sessions=await sweep_sessions(db, now=moment, dry_run=dry_run)
        if wanted("sessions")
        else None,
        invites=await sweep_invites(db, now=moment, dry_run=dry_run) if wanted("invites") else None,
        blobs=await sweep_blobs(
            db, storage_root, now=moment, grace=blob_grace, dry_run=dry_run
        )
        if wanted("blobs")
        else None,
        audit=await prune_audit(db, older_than=audit_older_than, now=moment, dry_run=dry_run)
        if audit_older_than is not None
        else None,
    )
