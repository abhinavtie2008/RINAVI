from collections.abc import AsyncIterator
from functools import partial
from typing import Annotated, Any

from fastapi import Depends, HTTPException, Request, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.db import get_session
from app.core.locks import mutation_locks
from app.modules.consent import service as consent_service
from app.modules.consent.purposes import ConsentPurpose
from app.modules.identity import service as identity_service
from app.modules.identity.models import User

DbSession = Annotated[AsyncSession, Depends(get_session)]


async def get_current_user(request: Request, db: DbSession) -> User:
    settings = get_settings()
    token = request.cookies.get(settings.cookie_name)
    if token is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Not authenticated"
        )
    user = await identity_service.get_user_for_token(db, token)
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid session"
        )
    return user


CurrentUser = Annotated[User, Depends(get_current_user)]


async def require_active_consent(
    purpose: ConsentPurpose, user: CurrentUser, db: DbSession
) -> None:
    if not await consent_service.has_active_consent(db, user, purpose):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Active consent required for {purpose}",
        )


def ConsentRequired(purpose: ConsentPurpose) -> Any:
    return Depends(partial(require_active_consent, purpose=purpose))


async def _serialize_profile_writes(user: CurrentUser) -> AsyncIterator[None]:
    """Hold one lock per citizen while a profile write reads, edits and commits.

    Promoting a document, correcting a value and rejecting one all read a profile row,
    decide from its status, and write it back. Overlapping requests for the same citizen
    would each decide from the same old status; a document value could then replace a
    correction the citizen had just confirmed, or one correction could drop the other
    from the history. The handler reads its rows after this dependency has run.
    """
    async with mutation_locks.hold(("profile", user.id)):
        yield


ProfileWrite = Depends(_serialize_profile_writes)


async def _serialize_account_writes(user: CurrentUser) -> AsyncIterator[None]:
    """Hold one lock per citizen while a consent change reads, edits and commits.

    A withdrawal reads the grant, sets `withdrawn_at` if it is empty and audits the
    change. Two at once would both see it empty, the second would move the timestamp the
    first returned, and both would write an audit row. After this lock the second one
    reads the committed withdrawal and does nothing.
    """
    async with mutation_locks.hold(("account", user.id)):
        yield


AccountWrite = Depends(_serialize_account_writes)
