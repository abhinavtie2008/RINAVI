"""Sweep dead session rows: expired and revoked.

A session past `expires_at` is rejected on read, and sign-out sets
`revoked_at`, but neither removes the row (docs/compliance/retention-policy.md
§4). Each row is a hash and two timestamps linked to a user id, so this removes
the ones that can no longer authenticate anyone.

Only the `sessions` table is touched. Audit events are not: how long they are
kept is a retention-policy decision, not a maintenance command's. A live
session, and the account it belongs to, are never affected.
"""

from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import delete, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.identity.models import Session, utcnow


@dataclass(frozen=True)
class SweepReport:
    revoked: int  # revoked at any time, whether or not also expired
    expired: int  # expired and never revoked
    remaining: int  # live sessions left (neither revoked nor expired)
    dry_run: bool

    @property
    def total(self) -> int:
        return self.revoked + self.expired

    def lines(self) -> list[str]:
        verb = "would delete" if self.dry_run else "deleted"
        return [
            f"sessions {verb}: revoked={self.revoked} expired={self.expired} total={self.total}",
            f"sessions remaining (live): {self.remaining}",
            "audit events: untouched",
        ]


def _dead(now: datetime):
    # The same test the app applies on read: revoked, or expires_at is in the past.
    return or_(Session.revoked_at.is_not(None), Session.expires_at < now)


async def _count(db: AsyncSession, *conditions) -> int:
    statement = select(func.count()).select_from(Session)
    for condition in conditions:
        statement = statement.where(condition)
    return int((await db.execute(statement)).scalar_one())


async def sweep_sessions(
    db: AsyncSession, *, now: datetime | None = None, dry_run: bool = False
) -> SweepReport:
    """Delete (or, with dry_run, count) revoked and expired sessions; commit if deleting."""
    moment = utcnow() if now is None else now
    revoked = await _count(db, Session.revoked_at.is_not(None))
    expired = await _count(db, Session.revoked_at.is_(None), Session.expires_at < moment)
    if not dry_run and revoked + expired:
        await db.execute(delete(Session).where(_dead(moment)))
        await db.commit()
    live = await _count(db, Session.revoked_at.is_(None), Session.expires_at >= moment)
    return SweepReport(revoked=revoked, expired=expired, remaining=live, dry_run=dry_run)
