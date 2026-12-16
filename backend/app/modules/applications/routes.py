import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import APIRouter, HTTPException, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import ConsentRequired, CurrentUser, DbSession
from app.core.locks import mutation_locks
from app.modules.applications import schemas, service
from app.modules.applications.models import ApplicationDraft
from app.modules.applications.service import DraftError
from app.modules.audit.service import emit_audit
from app.modules.catalog.loader import CatalogError
from app.modules.identity.models import User
from app.modules.locker import schemas as locker_schemas
from app.modules.locker import service as locker_service

router = APIRouter(prefix="/applications", tags=["applications"])
CONSENT = ConsentRequired("applications.preparation")
TRACKING = ConsentRequired("locker.tracking")


async def _get_draft_or_404(
    db: AsyncSession, user: User, draft_id: uuid.UUID
) -> ApplicationDraft:
    draft = await service.get_own_draft(db, user, draft_id)
    if draft is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Draft not found"
        )
    return draft


@asynccontextmanager
async def _locked_draft(
    db: AsyncSession, user: User, draft_id: uuid.UUID
) -> AsyncIterator[ApplicationDraft]:
    """Hold the draft's lock from the read to the commit.

    Every handler that changes a draft reads it, edits a JSON value in Python and
    writes the whole value back. Two requests that overlap would otherwise read the
    same starting value and the later commit would drop the earlier one's change.
    The draft is loaded after the lock is taken, so it is the last committed state.
    """
    async with mutation_locks.hold(("draft", draft_id)):
        yield await _get_draft_or_404(db, user, draft_id)


def _raise_draft_error(error: DraftError) -> None:
    http_status = (
        status.HTTP_404_NOT_FOUND
        if error.code == "unknown_field"
        else status.HTTP_422_UNPROCESSABLE_CONTENT
    )
    raise HTTPException(status_code=http_status, detail=error.code) from error


@router.post(
    "/drafts",
    response_model=schemas.DraftOut,
    status_code=status.HTTP_201_CREATED,
    dependencies=[CONSENT],
)
async def create_draft(
    payload: schemas.DraftCreateIn, user: CurrentUser, db: DbSession
) -> schemas.DraftOut:
    try:
        draft = await service.create_draft(db, user, payload.service_slug)
    except CatalogError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Service not found"
        ) from exc
    await emit_audit(
        db,
        actor_user_id=user.id,
        action="application.draft_created",
        resource_type="application_draft",
        resource_id=str(draft.id),
        details={"service_slug": draft.service_slug},
    )
    await db.commit()
    return await service.draft_out(db, user, draft)


@router.get(
    "/drafts", response_model=list[schemas.DraftOut], dependencies=[CONSENT]
)
async def list_drafts(user: CurrentUser, db: DbSession) -> list[schemas.DraftOut]:
    drafts = await service.list_drafts(db, user)
    return await service.drafts_out(db, user, drafts)


@router.get(
    "/drafts/{draft_id}", response_model=schemas.DraftOut, dependencies=[CONSENT]
)
async def get_draft(
    draft_id: uuid.UUID, user: CurrentUser, db: DbSession
) -> schemas.DraftOut:
    draft = await _get_draft_or_404(db, user, draft_id)
    return await service.draft_out(db, user, draft)


@router.put(
    "/drafts/{draft_id}/fields/{field_id}",
    response_model=schemas.DraftOut,
    dependencies=[CONSENT],
)
async def update_field(
    draft_id: uuid.UUID,
    field_id: str,
    payload: schemas.FieldUpdateIn,
    user: CurrentUser,
    db: DbSession,
) -> schemas.DraftOut:
    async with _locked_draft(db, user, draft_id) as draft:
        try:
            service.set_field_value(
                draft,
                field_id,
                payload.value,
                override_profile=payload.override_profile,
            )
        except DraftError as exc:
            _raise_draft_error(exc)
        await emit_audit(
            db,
            actor_user_id=user.id,
            action="application.draft_field_updated",
            resource_type="application_draft",
            resource_id=str(draft.id),
            details={"field_id": field_id},
        )
        await db.commit()
        return await service.draft_out(db, user, draft)


@router.post(
    "/drafts/{draft_id}/refresh",
    response_model=schemas.DraftOut,
    dependencies=[CONSENT],
)
async def refresh_draft(
    draft_id: uuid.UUID, user: CurrentUser, db: DbSession
) -> schemas.DraftOut:
    async with _locked_draft(db, user, draft_id) as draft:
        await service.refresh_draft(db, user, draft)
        await emit_audit(
            db,
            actor_user_id=user.id,
            action="application.draft_refreshed",
            resource_type="application_draft",
            resource_id=str(draft.id),
            details={"service_slug": draft.service_slug},
        )
        await db.commit()
        return await service.draft_out(db, user, draft)


@router.put(
    "/drafts/{draft_id}/documents/{document_id}",
    response_model=schemas.DraftOut,
    dependencies=[CONSENT],
)
async def link_document(
    draft_id: uuid.UUID,
    document_id: uuid.UUID,
    payload: schemas.DocumentLinkIn,
    user: CurrentUser,
    db: DbSession,
) -> schemas.DraftOut:
    async with _locked_draft(db, user, draft_id) as draft:
        try:
            await service.link_document(db, user, draft, document_id, payload.group_id)
        except DraftError as exc:
            _raise_draft_error(exc)
        await emit_audit(
            db,
            actor_user_id=user.id,
            action="application.document_linked",
            resource_type="application_draft",
            resource_id=str(draft.id),
            details={"group_id": payload.group_id, "document_id": str(document_id)},
        )
        await db.commit()
        return await service.draft_out(db, user, draft)


@router.delete(
    "/drafts/{draft_id}/documents/{document_id}",
    response_model=schemas.DraftOut,
    dependencies=[CONSENT],
)
async def unlink_document(
    draft_id: uuid.UUID,
    document_id: uuid.UUID,
    user: CurrentUser,
    db: DbSession,
    group_id: str | None = None,
) -> schemas.DraftOut:
    async with _locked_draft(db, user, draft_id) as draft:
        service.unlink_document(draft, document_id, group_id)
        await emit_audit(
            db,
            actor_user_id=user.id,
            action="application.document_unlinked",
            resource_type="application_draft",
            resource_id=str(draft.id),
            details={"document_id": str(document_id), "group_id": group_id},
        )
        await db.commit()
        return await service.draft_out(db, user, draft)


@router.put(
    "/drafts/{draft_id}/declaration",
    response_model=schemas.DraftOut,
    dependencies=[CONSENT],
)
async def update_declaration(
    draft_id: uuid.UUID,
    payload: schemas.DeclarationIn,
    user: CurrentUser,
    db: DbSession,
) -> schemas.DraftOut:
    async with _locked_draft(db, user, draft_id) as draft:
        service.set_declaration(draft, payload.confirmed)
        await emit_audit(
            db,
            actor_user_id=user.id,
            action="application.declaration_updated",
            resource_type="application_draft",
            resource_id=str(draft.id),
            details={"confirmed": payload.confirmed},
        )
        await db.commit()
        return await service.draft_out(db, user, draft)


@router.get(
    "/drafts/{draft_id}/export",
    response_model=schemas.ExportOut,
    dependencies=[CONSENT],
)
async def export_draft(
    draft_id: uuid.UUID, user: CurrentUser, db: DbSession
) -> schemas.ExportOut:
    draft = await _get_draft_or_404(db, user, draft_id)
    issues = await service.validation_issues(db, user, draft)
    if issues:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Draft has unresolved issues",
        )
    text = await service.build_export(db, user, draft)
    await emit_audit(
        db,
        actor_user_id=user.id,
        action="application.draft_exported",
        resource_type="application_draft",
        resource_id=str(draft.id),
        details={"service_slug": draft.service_slug},
    )
    await db.commit()
    return schemas.ExportOut(text=text)


@router.post(
    "/drafts/{draft_id}/complete",
    response_model=locker_schemas.CaseOut,
    dependencies=[CONSENT, TRACKING],
)
async def complete_draft(
    draft_id: uuid.UUID, user: CurrentUser, db: DbSession
) -> locker_schemas.CaseOut:
    async with _locked_draft(db, user, draft_id) as draft:
        existing = await locker_service.get_case_by_draft(db, user, draft_id)
        if existing is not None:
            return await locker_service.case_out(db, existing)
        issues = await service.validation_issues(db, user, draft)
        if issues:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Draft has unresolved issues",
            )
        snapshot, text = await service.build_packet(db, user, draft)
        user_id, draft_id, service_slug = user.id, draft.id, draft.service_slug
        try:
            case = await locker_service.create_case(db, user, draft, snapshot, text)
            await emit_audit(
                db,
                actor_user_id=user.id,
                action="application.case_created",
                resource_type="application_case",
                resource_id=str(case.id),
                details={"service_slug": service_slug},
            )
            await db.commit()
        except IntegrityError as exc:
            # draft_id is unique: when two completes race, the check above can
            # miss and the flush fails. The loser returns the winner's case rather
            # than a 500, and both callers see the same packet.
            await db.rollback()
            # The rollback expires every loaded instance, so neither user nor draft
            # may be touched again here; the ids were captured before the flush.
            existing = await locker_service.get_case_by_user_and_draft(
                db, user_id, draft_id
            )
            if existing is None:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Case could not be created; try again",
                ) from exc
            return await locker_service.case_out(db, existing)
        return await locker_service.case_out(db, case)


@router.delete("/drafts", status_code=status.HTTP_204_NO_CONTENT)
async def delete_all_drafts(user: CurrentUser, db: DbSession) -> None:
    """Erase every draft without requiring the preparation purpose.

    The web app offers this on the consent gate, where it cannot list drafts to
    offer per-draft deletion instead: the list route needs
    ``applications.preparation`` and returns 403 once it is withdrawn. One
    audit event per draft keeps the action vocabulary identical to a single
    delete, so nothing downstream has to learn a new action.
    """
    drafts = await service.list_drafts(db, user)
    # Every draft this erase will touch is locked before any of them goes, so a
    # save that is in flight either commits first or waits and finds it gone;
    # without this it could commit into a row being deleted and fail with a 500.
    async with mutation_locks.hold_many(("draft", draft.id) for draft in drafts):
        for draft in drafts:
            draft_id, service_slug = draft.id, draft.service_slug
            await db.delete(draft)
            await emit_audit(
                db,
                actor_user_id=user.id,
                action="application.draft_deleted",
                resource_type="application_draft",
                resource_id=str(draft_id),
                details={"service_slug": service_slug, "bulk": True},
            )
        await db.commit()


# Deliberately ungated, like document and account deletion: erasure must not
# depend on a consent the citizen may have just withdrawn. A withdrawn
# ``applications.preparation`` grant still leaves the draft readable by anyone
# with database access, so the delete route stays available; reading and
# editing it remain behind ``CONSENT``.
@router.delete(
    "/drafts/{draft_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def delete_draft(
    draft_id: uuid.UUID, user: CurrentUser, db: DbSession
) -> None:
    # Same lock as an edit, so the two cannot interleave: whichever runs second
    # reads the committed state and either edits the draft or reports it gone.
    async with _locked_draft(db, user, draft_id) as draft:
        service_slug = draft.service_slug
        await db.delete(draft)
        await emit_audit(
            db,
            actor_user_id=user.id,
            action="application.draft_deleted",
            resource_type="application_draft",
            resource_id=str(draft_id),
            details={"service_slug": service_slug},
        )
        await db.commit()
