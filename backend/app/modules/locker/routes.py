import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import APIRouter, HTTPException, status

from app.api.deps import ConsentRequired, CurrentUser, DbSession
from app.core.locks import mutation_locks
from app.modules.applications import service as applications_service
from app.modules.audit.service import emit_audit
from app.modules.catalog.loader import CatalogError
from app.modules.locker import schemas, service
from app.modules.locker.models import ApplicationCase
from app.modules.locker.service import CaseError

router = APIRouter(prefix="/locker", tags=["locker"])
CONSENT = ConsentRequired("locker.tracking")
# Apply-again assembles a fresh draft out of profile data and vault documents,
# which is preparation work; tracking consent does not cover it.
PREPARATION = ConsentRequired("applications.preparation")


def _clean(value: str | None) -> str | None:
    return value if value else None


async def _get_case_or_404(
    db: DbSession, user: CurrentUser, case_id: uuid.UUID
) -> ApplicationCase:
    case = await service.get_case_for_user(db, user, case_id)
    if case is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Case not found"
        )
    return case


@asynccontextmanager
async def _locked_case(
    db: DbSession, user: CurrentUser, case_id: uuid.UUID
) -> AsyncIterator[ApplicationCase]:
    """Hold the case's lock from the read to the commit.

    Progress only moves forward, and that is decided by comparing the status that was
    just read. Two events recorded at once would each compare against the same old
    status, and the one that committed last could move the summary backwards.
    """
    async with mutation_locks.hold(("case", case_id)):
        yield await _get_case_or_404(db, user, case_id)


@router.get(
    "/cases", response_model=list[schemas.CaseSummaryOut], dependencies=[CONSENT]
)
async def list_cases(
    user: CurrentUser, db: DbSession
) -> list[schemas.CaseSummaryOut]:
    cases = await service.list_cases(db, user)
    return [
        schemas.CaseSummaryOut(
            id=case.id,
            service_slug=case.service_slug,
            service_name=case.service_name,
            status=case.status,
            reference_number=case.reference_number,
            created_at=case.created_at,
        )
        for case in cases
    ]


@router.delete("/cases", status_code=status.HTTP_204_NO_CONTENT)
async def delete_all_cases(user: CurrentUser, db: DbSession) -> None:
    # The consent gate offers this when listing is refused, mirroring the draft
    # collection route. It is the only erase path that works without reading
    # any case content first.
    cases = await service.list_cases(db, user)
    # Lock every case this erase covers before deleting any, so an event that is
    # in flight either commits first or waits and finds its case gone. The delete
    # itself stays a single statement, so a case created meanwhile is still
    # erased rather than silently surviving.
    async with mutation_locks.hold_many(("case", case.id) for case in cases):
        count = await service.delete_all_cases(db, user)
        if count:
            await emit_audit(
                db,
                actor_user_id=user.id,
                action="locker.cases_deleted",
                resource_type="user",
                resource_id=str(user.id),
                details={"count": count},
            )
        await db.commit()


@router.get(
    "/cases/{case_id}", response_model=schemas.CaseOut, dependencies=[CONSENT]
)
async def get_case(
    case_id: uuid.UUID, user: CurrentUser, db: DbSession
) -> schemas.CaseOut:
    case = await _get_case_or_404(db, user, case_id)
    return await service.case_out(db, case)


@router.delete("/cases/{case_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_case(
    case_id: uuid.UUID, user: CurrentUser, db: DbSession
) -> None:
    # Deliberately no consent dependency: withdrawing tracking consent must not
    # trap the record it was granted for. Ownership still gates the delete, and
    # an id that is absent or someone else's is answered with the same 204 so a
    # retry stays idempotent without confirming that the id exists.
    # Same lock as recording an event: the event either commits before the
    # delete or finds the case gone, instead of writing into a deleted row.
    async with mutation_locks.hold(("case", case_id)):
        case = await service.get_case_for_user(db, user, case_id)
        if case is None:
            return
        service_slug = case.service_slug
        await service.delete_case(db, case)
        await emit_audit(
            db,
            actor_user_id=user.id,
            action="locker.case_deleted",
            resource_type="application_case",
            resource_id=str(case_id),
            details={"service_slug": service_slug},
        )
        await db.commit()


@router.post(
    "/cases/{case_id}/events",
    response_model=schemas.CaseOut,
    dependencies=[CONSENT],
)
async def record_case_event(
    case_id: uuid.UUID,
    payload: schemas.CaseEventIn,
    user: CurrentUser,
    db: DbSession,
) -> schemas.CaseOut:
    async with _locked_case(db, user, case_id) as case:
        if isinstance(payload, schemas.SubmittedEventIn):
            event_payload = {"reference_number": _clean(payload.reference_number)}
        elif isinstance(payload, schemas.AcknowledgedEventIn):
            event_payload = {
                "acknowledgement_number": _clean(payload.acknowledgement_number)
            }
        elif isinstance(payload, schemas.OutcomeReceivedEventIn):
            event_payload = {"outcome_notes": _clean(payload.outcome_notes)}
        elif isinstance(payload, schemas.DeadlineUpdatedEventIn):
            event_payload = {
                "deadline_at": payload.deadline_at.isoformat()
                if payload.deadline_at
                else None
            }
        else:
            event_payload = {}
        try:
            await service.record_event(db, case, payload.type, event_payload)
        except CaseError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=exc.code
            ) from exc
        await emit_audit(
            db,
            actor_user_id=user.id,
            action="locker.event_recorded",
            resource_type="application_case",
            resource_id=str(case.id),
            details={"event_type": payload.type},
        )
        await db.commit()
        return await service.case_out(db, case)


@router.post(
    "/cases/{case_id}/apply-again",
    response_model=schemas.ApplyAgainOut,
    status_code=status.HTTP_201_CREATED,
    dependencies=[CONSENT, PREPARATION],
)
async def apply_again(
    case_id: uuid.UUID, user: CurrentUser, db: DbSession
) -> schemas.ApplyAgainOut:
    case = await _get_case_or_404(db, user, case_id)
    try:
        draft, suggested_links = await service.apply_again(db, user, case)
    except CatalogError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Service not found"
        ) from exc
    await emit_audit(
        db,
        actor_user_id=user.id,
        action="locker.apply_again",
        resource_type="application_case",
        resource_id=str(case.id),
        details={"case_id": str(case.id), "draft_id": str(draft.id)},
    )
    await db.commit()
    return schemas.ApplyAgainOut(
        draft=await applications_service.draft_out(db, user, draft),
        suggested_links=[
            schemas.SuggestionOut(
                document_id=item["document_id"], group_id=item["group_id"]
            )
            for item in suggested_links
        ],
    )
