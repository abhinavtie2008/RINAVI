import hashlib
import re
import secrets
import uuid
from datetime import timedelta
from typing import Any, cast

from sqlalchemy import delete, or_, select, update
from sqlalchemy.engine import CursorResult
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.modules.audit.service import emit_audit
from app.modules.identity.models import PilotInvite, Session, User, utcnow

PILOT_INVITE_TTL = timedelta(minutes=15)
PILOT_EMAIL_DOMAIN = "rinavi.test"
_LABEL = re.compile(r"^[A-Za-z0-9_-]{1,32}$")
_PILOT_EMAIL = re.compile(
    r"^pilot\+([A-Za-z0-9_-]{1,32})@" + re.escape(PILOT_EMAIL_DOMAIN) + r"$"
)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def new_session_token() -> str:
    return secrets.token_urlsafe(32)


def canonical_email(email: str) -> str:
    return email.strip().lower()


async def find_user_by_email(db: AsyncSession, email: str) -> User | None:
    result = await db.execute(select(User).where(User.email == email))
    return result.scalar_one_or_none()


async def get_or_create_user(db: AsyncSession, email: str) -> User:
    email = canonical_email(email)
    user = await find_user_by_email(db, email)
    if user is not None:
        return user
    try:
        user = User(email=email, display_name=email.split("@")[0])
        db.add(user)
        await db.flush()
    except IntegrityError:
        # users.email is unique: two sign-ins for the same address can both
        # miss the read above. The loser rolls back and returns the winner's
        # row rather than a 500. Nothing else is written this early in a
        # sign-in, so the rollback discards only the failed insert.
        await db.rollback()
        user = await find_user_by_email(db, email)
        if user is None:
            raise
    return user


async def create_session(
    db: AsyncSession, user: User, *, ttl_hours: int | None = None
) -> str:
    settings = get_settings()
    token = new_session_token()
    hours = settings.session_ttl_hours if ttl_hours is None else ttl_hours
    db.add(
        Session(
            user_id=user.id,
            token_hash=hash_token(token),
            expires_at=utcnow() + timedelta(hours=hours),
        )
    )
    await db.flush()
    return token


async def get_user_for_token(db: AsyncSession, token: str) -> User | None:
    result = await db.execute(
        select(Session).where(Session.token_hash == hash_token(token))
    )
    session = result.scalar_one_or_none()
    if session is None or session.revoked_at is not None:
        return None
    if session.expires_at < utcnow():
        return None
    return await db.get(User, session.user_id)


async def revoke_session(db: AsyncSession, token: str) -> uuid.UUID | None:
    result = await db.execute(
        select(Session).where(Session.token_hash == hash_token(token))
    )
    session = result.scalar_one_or_none()
    # A session that is already revoked keeps its original revoked_at and
    # reports nothing, so replaying a stale cookie cannot rewrite the time of
    # the real sign-out or add a second "signed out" audit event.
    if session is not None and session.revoked_at is None:
        session.revoked_at = utcnow()
        await db.flush()
        return session.user_id
    return None


async def delete_user(db: AsyncSession, user: User) -> None:
    # An invite issued for this label but not yet consumed has no user_id, so
    # the FK cascade alone would leave it behind as a fresh way back in.
    invite_filters = [PilotInvite.user_id == user.id]
    label = pilot_label_from_email(user.email)
    if label is not None:
        invite_filters.append(PilotInvite.label == label)
    await db.execute(delete(PilotInvite).where(or_(*invite_filters)))
    await emit_audit(
        db,
        actor_user_id=user.id,
        action="account.deleted",
        resource_type="user",
        resource_id=str(user.id),
        details={"email": user.email},
    )
    await db.delete(user)
    await db.flush()


def normalize_pilot_label(label: str) -> str:
    """Return the operator session label or refuse it.

    The label becomes part of a reserved synthetic address and of audit rows,
    so it is deliberately narrow: letters, digits, hyphen and underscore, at
    most 32 characters. It is not an email and participants never type it.
    """
    normalized = label.strip().upper()
    if not _LABEL.fullmatch(normalized):
        raise ValueError(
            "pilot label must be 1-32 characters of letters, digits, '-' or '_'"
        )
    return normalized


def pilot_email(label: str) -> str:
    return f"pilot+{label.lower()}@{PILOT_EMAIL_DOMAIN}"


def pilot_label_from_email(email: str) -> str | None:
    """Return the session label from a synthetic pilot address, if it is one.

    The wipe uses this to remove an unconsumed invite that has no `user_id`
    yet: it is still scoped to the label, not to the account row, and must
    not outlive the participant it was issued for.
    """
    match = _PILOT_EMAIL.fullmatch(email)
    return match.group(1).upper() if match else None


async def issue_pilot_invite(
    db: AsyncSession, label: str, *, reissued: bool = False
) -> tuple[PilotInvite, str]:
    """Create one 15-minute invite and return its plaintext token once.

    Any earlier unconsumed invite for the same label is invalidated first: a
    reloaded in-app browser gets a fresh link, and the old one stops working.
    A consumed invite is left alone because its user identity is reused.
    """
    label = normalize_pilot_label(label)
    now = utcnow()
    previous = (
        await db.execute(
            select(PilotInvite).where(
                PilotInvite.label == label,
                PilotInvite.consumed_at.is_(None),
                PilotInvite.revoked_at.is_(None),
            )
        )
    ).scalars().all()
    for invite in previous:
        invite.revoked_at = now
        await emit_audit(
            db,
            actor_user_id=None,
            action="identity.pilot_invite_revoked",
            resource_type="pilot_invite",
            resource_id=str(invite.id),
            details={"label": label, "reason": "reissued" if reissued else "replaced"},
        )

    token = new_session_token()
    invite = PilotInvite(
        label=label,
        token_hash=hash_token(token),
        expires_at=now + PILOT_INVITE_TTL,
    )
    db.add(invite)
    await db.flush()
    await emit_audit(
        db,
        actor_user_id=None,
        action="identity.pilot_invite_reissued"
        if reissued
        else "identity.pilot_invite_issued",
        resource_type="pilot_invite",
        resource_id=str(invite.id),
        details={"label": label, "expires_at": invite.expires_at.isoformat()},
    )
    return invite, token


async def consume_pilot_invite(
    db: AsyncSession, token: str
) -> tuple[User, PilotInvite] | None:
    """Atomically burn a valid invite and return its synthetic identity.

    The conditional UPDATE is the single-use gate: only one request can change
    consumed_at from NULL. A second request receives the same generic failure
    as an expired or unknown token.
    """
    now = utcnow()
    invite = (
        await db.execute(
            select(PilotInvite).where(PilotInvite.token_hash == hash_token(token))
        )
    ).scalar_one_or_none()
    if invite is None:
        return None
    claimed = await db.execute(
        update(PilotInvite)
        .where(
            PilotInvite.id == invite.id,
            PilotInvite.consumed_at.is_(None),
            PilotInvite.revoked_at.is_(None),
            PilotInvite.expires_at > now,
        )
        .values(consumed_at=now)
    )
    if (cast(CursorResult[Any], claimed).rowcount or 0) != 1:
        return None

    email = pilot_email(invite.label)
    user = await find_user_by_email(db, email)
    if user is None:
        user = User(email=email, display_name=f"Pilot {invite.label}")
        db.add(user)
        try:
            await db.flush()
        except IntegrityError:
            # Two simultaneous first uses of one label cannot both create the
            # identity. Fail closed; the winner transaction owns the invite.
            await db.rollback()
            return None
    await db.execute(
        update(PilotInvite)
        .where(PilotInvite.id == invite.id)
        .values(user_id=user.id)
    )
    await db.flush()
    return user, invite


async def revoke_pilot_label(db: AsyncSession, label: str) -> tuple[int, int]:
    """Revoke every live invite for a label and end that identity's sessions.

    This is the operator emergency stop, so it is intentionally broader than
    re-issue: sessions created from a consumed invite are revoked too. It
    returns the number of invite rows and sessions changed; zero is not an
    error, because the operator may be revoking a label whose invite was
    already used and whose session is still the thing that must stop.
    """
    label = normalize_pilot_label(label)
    now = utcnow()
    invites = (
        await db.execute(
            select(PilotInvite).where(
                PilotInvite.label == label, PilotInvite.revoked_at.is_(None)
            )
        )
    ).scalars().all()
    for invite in invites:
        invite.revoked_at = now
        await emit_audit(
            db,
            actor_user_id=None,
            action="identity.pilot_invite_revoked",
            resource_type="pilot_invite",
            resource_id=str(invite.id),
            details={"label": label, "reason": "operator"},
        )

    user = await find_user_by_email(db, pilot_email(label))
    revoked_sessions = 0
    if user is not None:
        sessions = (
            await db.execute(
                select(Session).where(
                    Session.user_id == user.id, Session.revoked_at.is_(None)
                )
            )
        ).scalars().all()
        for session in sessions:
            session.revoked_at = now
            revoked_sessions += 1
        if revoked_sessions:
            await emit_audit(
                db,
                actor_user_id=user.id,
                action="identity.sessions_revoked",
                resource_type="user",
                resource_id=str(user.id),
                details={"label": label, "reason": "pilot_invite_revoked"},
            )
    await db.flush()
    return len(invites), revoked_sessions
