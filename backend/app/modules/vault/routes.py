import logging
import uuid
from urllib.parse import quote

from fastapi import APIRouter, HTTPException, Request, Response, UploadFile, status

from app.api.deps import ConsentRequired, CurrentUser, DbSession
from app.core.rate_limit import (
    DOCUMENT_CONTENT_LIMIT,
    UPLOAD_LIMIT,
    limiter,
    session_or_ip,
)
from app.modules.audit.service import emit_audit
from app.modules.documents.pipeline import process_document
from app.modules.profile import service as profile_service
from app.modules.vault import schemas, service, validation
from app.modules.vault.models import DocumentStatus
from app.modules.vault.storage import StorageEncryptionError, get_storage

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/vault", tags=["vault"])


def _discard_blob(user_id: uuid.UUID, document_id: uuid.UUID) -> None:
    # Best effort: the caller is already failing, and an orphan is worse than
    # a missing file because nothing can reach it, erase it or count it.
    try:
        get_storage().delete(user_id, document_id)
    except OSError as exc:
        logger.warning(
            "Could not discard blob for %s: %s",
            document_id,
            exc.__class__.__name__,
        )


def _ascii_name_part(value: str) -> str:
    return "".join(
        ch for ch in value if ch.isascii() and (ch.isalnum() or ch in " ._-")
    ).strip(" ._-")


def _safe_download_name(filename: str) -> str:
    # Citizen-supplied. Starlette encodes header values as latin-1, so the
    # ASCII fallback must contain no non-ASCII characters (Devanagari names
    # used to raise UnicodeEncodeError). Quotes, CR/LF, and separators are
    # dropped so no caller-controlled bytes reach the header.
    stem, dot, suffix = filename.rpartition(".")
    if not dot:
        stem, suffix = filename, ""
    safe_stem = _ascii_name_part(stem) or "document"
    safe_suffix = _ascii_name_part(suffix)
    return f"{safe_stem}.{safe_suffix}" if safe_suffix else safe_stem


def _content_disposition(filename: str) -> str:
    fallback = _safe_download_name(filename)
    try:
        encoded = quote(filename, safe="")
    except UnicodeEncodeError:
        return f'attachment; filename="{fallback}"'
    return f"attachment; filename=\"{fallback}\"; filename*=UTF-8''{encoded}"


@router.post(
    "/documents",
    response_model=schemas.DocumentOut,
    status_code=status.HTTP_201_CREATED,
    dependencies=[ConsentRequired("documents.processing")],
)
@limiter.limit(UPLOAD_LIMIT, key_func=session_or_ip)
async def upload_document(
    request: Request,
    response: Response,
    file: UploadFile,
    user: CurrentUser,
    db: DbSession,
) -> schemas.DocumentOut:
    data = await file.read(validation.MAX_UPLOAD_BYTES + 1)
    if len(data) > validation.MAX_UPLOAD_BYTES:
        # Numeric 413: the Starlette constant name changed across versions.
        raise HTTPException(status_code=413, detail="File exceeds the 10 MB limit")
    if not data:
        # An empty file is a different problem from an unsupported one: the type
        # is fine, there is just nothing in it. The web app maps this exact
        # detail to its own message, so the two must change together.
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=validation.EMPTY_FILE_DETAIL,
        )
    content_type = validation.sniff_content_type(data)
    if content_type is None:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail="Supported types: PDF, PNG, JPEG, TXT",
        )

    document = await service.create_document(
        db,
        get_storage(),
        user,
        filename=file.filename or "document",
        content_type=content_type,
        data=data,
    )
    try:
        await process_document(db, get_storage(), document)
        await emit_audit(
            db,
            actor_user_id=user.id,
            action="document.uploaded",
            resource_type="document",
            resource_id=str(document.id),
            details={"content_type": content_type, "size_bytes": len(data)},
        )
        if document.status == DocumentStatus.PROCESSED:
            await emit_audit(
                db,
                actor_user_id=user.id,
                action="document.processed",
                resource_type="document",
                resource_id=str(document.id),
                details={"classification": document.classification},
            )
        await db.commit()
    except Exception:
        # The session rollback removes the only reference to the stored bytes.
        _discard_blob(user.id, document.id)
        raise
    return schemas.DocumentOut.model_validate(document)


@router.delete(
    "/documents/{document_id}", status_code=status.HTTP_204_NO_CONTENT
)
async def delete_document(
    document_id: uuid.UUID, user: CurrentUser, db: DbSession
) -> None:
    document = await service.get_own_document(db, user, document_id)
    if document is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND)
    await profile_service.mark_values_stale(db, user, document.id)
    await emit_audit(
        db,
        actor_user_id=user.id,
        action="document.deleted",
        resource_type="document",
        resource_id=str(document.id),
        details={"classification": document.classification},
    )
    # Erase the file before dropping the only handle to it. If the unlink
    # fails, keep the record so the citizen can retry the deletion.
    try:
        get_storage().delete(user.id, document.id)
    except OSError as exc:
        logger.error(
            "Document erase failed for %s: %s", document.id, exc.__class__.__name__
        )
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Document could not be erased; try again",
        ) from exc
    await db.delete(document)
    await db.commit()


@router.get(
    "/documents",
    response_model=list[schemas.DocumentOut],
    dependencies=[ConsentRequired("documents.processing")],
)
async def list_my_documents(
    user: CurrentUser, db: DbSession
) -> list[schemas.DocumentOut]:
    documents = await service.list_documents(db, user)
    return [schemas.DocumentOut.model_validate(d) for d in documents]


@router.get(
    "/documents/{document_id}",
    response_model=schemas.DocumentOut,
    dependencies=[ConsentRequired("documents.processing")],
)
async def get_document(
    document_id: uuid.UUID, user: CurrentUser, db: DbSession
) -> schemas.DocumentOut:
    document = await service.get_own_document(db, user, document_id)
    if document is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND)
    return schemas.DocumentOut.model_validate(document)


@router.get(
    "/documents/{document_id}/content",
    dependencies=[ConsentRequired("documents.processing")],
)
@limiter.limit(DOCUMENT_CONTENT_LIMIT, key_func=session_or_ip)
async def document_content(
    request: Request, document_id: uuid.UUID, user: CurrentUser, db: DbSession
) -> Response:
    document = await service.get_own_document(db, user, document_id)
    if document is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND)
    try:
        data = get_storage().read(user.id, document.id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND) from exc
    except StorageEncryptionError as exc:
        # Wrong or missing key, a modified file, or a blob moved to another
        # document. Class only in the log: the message names no content, but
        # the pattern elsewhere in this module is to keep it that way.
        logger.error(
            "Document content unreadable for %s: %s",
            document.id,
            exc.__class__.__name__,
        )
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Document content could not be read; try again later",
        ) from exc
    return Response(
        content=data,
        media_type=document.content_type,
        headers={
            "Cache-Control": "no-store, private",
            "X-Content-Type-Options": "nosniff",
            "Content-Disposition": _content_disposition(
                document.original_filename
            ),
        },
    )


@router.get(
    "/documents/{document_id}/fields",
    response_model=list[schemas.ExtractedFieldOut],
    dependencies=[ConsentRequired("documents.processing")],
)
async def document_fields(
    document_id: uuid.UUID, user: CurrentUser, db: DbSession
) -> list[schemas.ExtractedFieldOut]:
    document = await service.get_own_document(db, user, document_id)
    if document is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND)
    # Fields from an earlier successful read stay stored while a retry has failed (the next
    # success replaces them), but only a processed document has fields to offer: a document
    # that needs attention must not show values beside its warning as if they were current.
    if document.status != DocumentStatus.PROCESSED:
        return []
    fields = await service.list_fields(db, document)
    return [schemas.ExtractedFieldOut.model_validate(f) for f in fields]


@router.post(
    "/documents/{document_id}/retry",
    response_model=schemas.DocumentOut,
    dependencies=[ConsentRequired("documents.processing")],
)
@limiter.limit(UPLOAD_LIMIT, key_func=session_or_ip)
async def retry_document(
    request: Request,
    response: Response,
    document_id: uuid.UUID,
    user: CurrentUser,
    db: DbSession,
) -> schemas.DocumentOut:
    document = await service.get_own_document(db, user, document_id)
    if document is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND)
    await process_document(db, get_storage(), document)
    if document.status == DocumentStatus.PROCESSED:
        await emit_audit(
            db,
            actor_user_id=user.id,
            action="document.processed",
            resource_type="document",
            resource_id=str(document.id),
            details={"classification": document.classification, "retry": True},
        )
    await db.commit()
    return schemas.DocumentOut.model_validate(document)
