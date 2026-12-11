import json
import logging
import uuid

from fastapi import APIRouter, HTTPException, Request, Response, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from webauthn.helpers import bytes_to_base64url, parse_authentication_credential_json

from app.api.deps import CurrentUser, DbSession
from app.core.config import get_settings
from app.core.locks import mutation_locks
from app.core.rate_limit import (
    DEV_SIGNIN_LIMIT,
    EXPORT_LIMIT,
    PASSKEY_BEGIN_LIMIT,
    PASSKEY_FINISH_LIMIT,
    PILOT_INVITE_LIMIT,
    limiter,
    session_or_ip,
)
from app.modules.audit.service import emit_audit
from app.modules.consent import schemas as consent_schemas
from app.modules.consent import service as consent_service
from app.modules.identity import schemas, service, webauthn
from app.modules.identity.models import Credential, User
from app.modules.vault.storage import get_storage

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/auth", tags=["identity"])


def _require_passkeys_allowed() -> None:
    """Pilot invite mode is the only way in, so passkeys are off in it.

    Registration is included: a passkey added during a session would otherwise
    become a second sign-in path that bypasses the next invite.
    """
    if get_settings().pilot_invites_enabled:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND)


@router.post("/dev-signin", response_model=schemas.UserOut)
@limiter.limit(DEV_SIGNIN_LIMIT)
async def dev_signin(
    request: Request,
    payload: schemas.DevSigninRequest,
    response: Response,
    db: DbSession,
) -> schemas.UserOut:
    settings = get_settings()
    # Belt and braces: Settings refuses this combination outside development
    # already, but a route reached through a stale app object must still close.
    if (
        settings.environment not in {"development", "test"}
        or not settings.dev_signin_enabled
    ):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND)
    user = await service.get_or_create_user(db, payload.email)
    token = await service.create_session(db, user)
    await emit_audit(
        db,
        actor_user_id=user.id,
        action="identity.signed_in",
        resource_type="user",
        resource_id=str(user.id),
        details={"method": "dev"},
    )
    await db.commit()
    response.set_cookie(
        key=settings.cookie_name,
        value=token,
        httponly=True,
        samesite="lax",
        secure=settings.cookie_secure,
        max_age=settings.session_ttl_hours * 3600,
    )
    return schemas.UserOut.model_validate(user)


@router.get("/mode", response_model=schemas.AuthModeOut)
async def auth_mode() -> schemas.AuthModeOut:
    """Say which sign-in paths this deployment is allowed to offer.

    It exposes no secret and no participant data; the web app uses it to hide
    the dev form and passkeys when the pilot invite flag is on.
    """
    settings = get_settings()
    return schemas.AuthModeOut(
        dev_signin_enabled=settings.dev_signin_enabled
        and settings.environment in {"development", "test"},
        pilot_invites_enabled=settings.pilot_invites_enabled,
        passkeys_enabled=not settings.pilot_invites_enabled,
    )


@router.post("/pilot-invite/consume", response_model=schemas.UserOut)
@limiter.limit(PILOT_INVITE_LIMIT)
async def pilot_invite_consume(
    request: Request,
    response: Response,
    payload: schemas.PilotInviteConsumeRequest,
    db: DbSession,
) -> schemas.UserOut:
    """Exchange a single-use invite for a session.

    The token arrives in a JSON body, never a URL path or query string, so it
    does not reach the reverse proxy's request log. Every invalid state gets
    the same 401; a caller cannot tell expired from used from unknown.
    """
    settings = get_settings()
    if not settings.pilot_invites_enabled:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND)
    consumed = await service.consume_pilot_invite(db, payload.token)
    if consumed is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invite is invalid or has expired",
        )
    user, invite = consumed
    token = await service.create_session(
        db, user, ttl_hours=settings.pilot_session_ttl_hours
    )
    await emit_audit(
        db,
        actor_user_id=user.id,
        action="identity.signed_in",
        resource_type="user",
        resource_id=str(user.id),
        details={"method": "pilot_invite", "label": invite.label},
    )
    await db.commit()
    response.set_cookie(
        key=settings.cookie_name,
        value=token,
        httponly=True,
        samesite="lax",
        secure=settings.cookie_secure,
        max_age=settings.pilot_session_ttl_hours * 3600,
    )
    return schemas.UserOut.model_validate(user)


@router.get("/me", response_model=schemas.UserOut)
async def me(user: CurrentUser) -> schemas.UserOut:
    return schemas.UserOut.model_validate(user)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(request: Request, response: Response, db: DbSession) -> None:
    settings = get_settings()
    token = request.cookies.get(settings.cookie_name)
    if token is not None:
        # Two sign-outs of the same session at once would both find it live and
        # both audit the transition. Keyed by the token's hash, never the token.
        async with mutation_locks.hold(("session", service.hash_token(token))):
            user_id = await service.revoke_session(db, token)
            if user_id is not None:
                await emit_audit(
                    db,
                    actor_user_id=user_id,
                    action="identity.signed_out",
                    resource_type="user",
                    resource_id=str(user_id),
                )
            await db.commit()
    response.delete_cookie(settings.cookie_name)


@router.delete("/account", status_code=status.HTTP_204_NO_CONTENT)
async def delete_account(
    response: Response,
    user: CurrentUser,
    db: DbSession,
) -> None:
    settings = get_settings()
    user_id = user.id
    # Two deletions of the same account can both pass authentication before either
    # has run. The second must find the account gone and report success (the
    # account is erased), not fail on the audit row that points at the missing user.
    async with mutation_locks.hold(("account", user_id)):
        current = (
            await db.execute(
                select(User)
                .where(User.id == user_id)
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if current is None:
            response.delete_cookie(settings.cookie_name)
            return
        # Erase stored files before dropping the only handle to them. If this
        # fails, keep the account so the citizen can retry the deletion.
        try:
            get_storage().purge_user(user_id)
        except OSError as exc:
            # Without this the citizen sees a 503 and the operator sees nothing.
            # Class only: an OSError message can carry a path.
            logger.error(
                "Account erase failed for user %s: %s", user_id, exc.__class__.__name__
            )
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Account data could not be erased; try again",
            ) from exc
        await service.delete_user(db, current)
        await db.commit()
    response.delete_cookie(settings.cookie_name)


@router.get("/export", response_model=schemas.AccountExport)
@limiter.limit(EXPORT_LIMIT, key_func=session_or_ip)
async def export_account(
    request: Request, user: CurrentUser, db: DbSession, response: Response
) -> schemas.AccountExport:
    response.headers["Cache-Control"] = "no-store, private"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Content-Disposition"] = (
        'attachment; filename="rinavi-account-export.json"'
    )
    records = await consent_service.list_own_grants(db, user)
    return schemas.AccountExport(
        user=schemas.UserOut.model_validate(user),
        consent_records=[
            consent_schemas.ConsentRecordOut.model_validate(r) for r in records
        ],
    )


@router.post("/passkey/register/begin")
@limiter.limit(PASSKEY_BEGIN_LIMIT)
async def passkey_register_begin(
    request: Request, response: Response, user: CurrentUser, db: DbSession
) -> dict:
    _require_passkeys_allowed()
    result = await db.execute(select(Credential).where(Credential.user_id == user.id))
    existing_ids = [c.credential_id for c in result.scalars()]
    challenge_id, options_json = webauthn.registration_options(user, existing_ids)
    return {"challenge_id": challenge_id, "options": json.loads(options_json)}


@router.post("/passkey/register/finish", status_code=status.HTTP_201_CREATED)
@limiter.limit(PASSKEY_FINISH_LIMIT, key_func=session_or_ip)
async def passkey_register_finish(
    request: Request,
    response: Response,
    payload: schemas.PasskeyFinishRequest,
    user: CurrentUser,
    db: DbSession,
) -> dict:
    _require_passkeys_allowed()
    try:
        verification = webauthn.verify_registration(payload.challenge_id, payload.credential)
    except webauthn.PasskeyChallengeError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except webauthn.PasskeyVerificationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    credential = Credential(
        # Assigned here, not at flush, so the audit row below can name this
        # record. The audit `resource_id` is 120 characters; the authenticator's
        # credential id may be 512, and cutting a security identifier short
        # would make two credentials look alike.
        id=uuid.uuid4(),
        user_id=user.id,
        credential_id=bytes_to_base64url(verification.credential_id),
        public_key=bytes_to_base64url(verification.credential_public_key),
        sign_count=verification.sign_count,
    )
    try:
        # The unique credential_id can fail on any flush, and emit_audit flushes
        # before the commit, so the insert and the audit stay inside the try.
        db.add(credential)
        await emit_audit(
            db,
            actor_user_id=user.id,
            action="identity.passkey_registered",
            resource_type="credential",
            resource_id=str(credential.id),
        )
        await db.commit()
    except IntegrityError as exc:
        # Two finishes for the same authenticator race on the unique
        # credential_id; the loser must not become a 500 (and the audit row is
        # rolled back with it, since nothing was registered).
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This passkey is already registered",
        ) from exc
    return {"status": "registered"}


@router.post("/passkey/login/begin")
@limiter.limit(PASSKEY_BEGIN_LIMIT)
async def passkey_login_begin(request: Request, response: Response) -> dict:
    _require_passkeys_allowed()
    challenge_id, options_json = webauthn.authentication_options()
    return {"challenge_id": challenge_id, "options": json.loads(options_json)}


@router.post("/passkey/login/finish", response_model=schemas.UserOut)
@limiter.limit(PASSKEY_FINISH_LIMIT)
async def passkey_login_finish(
    request: Request,
    payload: schemas.PasskeyFinishRequest,
    response: Response,
    db: DbSession,
) -> schemas.UserOut:
    _require_passkeys_allowed()
    settings = get_settings()
    try:
        credential = parse_authentication_credential_json(
            payload.credential
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid credential"
        ) from exc

    result = await db.execute(
        select(Credential).where(
            Credential.credential_id == bytes_to_base64url(credential.raw_id)
        )
    )
    stored = result.scalar_one_or_none()
    if stored is None:
        webauthn.pop_challenge(payload.challenge_id)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Unknown credential"
        )

    try:
        new_sign_count = webauthn.verify_authentication(
            payload.challenge_id, payload.credential, stored
        )
    except webauthn.PasskeyChallengeError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except webauthn.PasskeyVerificationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    stored.sign_count = new_sign_count
    user = await db.get(User, stored.user_id)
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="User no longer exists"
        )
    token = await service.create_session(db, user)
    await emit_audit(
        db,
        actor_user_id=user.id,
        action="identity.signed_in",
        resource_type="user",
        resource_id=str(user.id),
        details={"method": "passkey"},
    )
    await db.commit()
    response.set_cookie(
        key=settings.cookie_name,
        value=token,
        httponly=True,
        samesite="lax",
        secure=settings.cookie_secure,
        max_age=settings.session_ttl_hours * 3600,
    )
    return schemas.UserOut.model_validate(user)
