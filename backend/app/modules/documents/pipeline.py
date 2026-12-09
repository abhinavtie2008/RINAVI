import asyncio
import logging

from sqlalchemy import delete
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.redaction import REDACTED
from app.modules.documents.extraction import (
    UNSUPPORTED,
    classify,
    extract_candidates,
    extract_text_from_pdf,
    extract_text_from_txt,
)
from app.modules.documents.models import ExtractedField
from app.modules.documents.pdf_worker import extract_text_isolated
from app.modules.identity.models import utcnow
from app.modules.vault.models import Document, DocumentStatus
from app.modules.vault.storage import StorageBackend, StorageEncryptionError

logger = logging.getLogger(__name__)

_IMAGE_TYPES = {"image/png", "image/jpeg"}


async def _extract_pdf_text(data: bytes) -> tuple[str, str | None]:
    settings = get_settings()
    if settings.pdf_parse_isolated:
        return await extract_text_isolated(
            data,
            memory_mb=settings.pdf_parse_memory_mb,
            max_concurrent=settings.pdf_parse_max_concurrent,
        )
    # In-process: a thread, off the event loop, that nothing can stop.
    return await asyncio.to_thread(extract_text_from_pdf, data)


async def process_document(
    db: AsyncSession, storage: StorageBackend, document: Document
) -> None:
    document.status = DocumentStatus.PROCESSING
    try:
        data = storage.read(document.user_id, document.id)
    except (OSError, StorageEncryptionError) as exc:
        # A record can outlive its bytes (an interrupted delete, a lost
        # volume), or its bytes can no longer be opened (a rotated key, a
        # modified file, a blob moved between documents). Report that state
        # rather than failing the whole request with a 500.
        logger.error(
            "Document content unreadable for %s: %s",
            document.id,
            exc.__class__.__name__,
        )
        document.status = DocumentStatus.NEEDS_ATTENTION
        document.note = "content_unavailable"
        await db.flush()
        return

    if document.content_type in _IMAGE_TYPES:
        document.status = DocumentStatus.NEEDS_ATTENTION
        document.note = "ocr_not_configured"
        await db.flush()
        return

    try:
        if document.content_type == "application/pdf":
            # PDF parsing is CPU work and runs in a killable child process
            # (or, when isolation is off, a thread): neither touches the DB.
            text, note = await _extract_pdf_text(data)
        else:
            text = extract_text_from_txt(data)
            note = None
        if note is not None:
            document.status = DocumentStatus.NEEDS_ATTENTION
            document.note = note
            await db.flush()
            return
        if not text.strip():
            document.status = DocumentStatus.NEEDS_ATTENTION
            document.note = "no_text_layer"
            await db.flush()
            return
        candidates = extract_candidates(text)
    except Exception as exc:
        # Log the class only: parser exception messages can embed untrusted
        # document text, which must not reach application logs. An error that
        # came back from the parser child carries the parser's own class name.
        reason = getattr(exc, "reported_class", exc.__class__.__name__)
        logger.error("Document processing failed for %s: %s", document.id, reason)
        document.status = DocumentStatus.NEEDS_ATTENTION
        document.note = f"extraction_failed: {reason}"[:200]
        await db.flush()
        return

    if not candidates:
        document.status = DocumentStatus.NEEDS_ATTENTION
        document.note = "no_fields_detected"
        document.classification = UNSUPPORTED
        await db.flush()
        return

    await db.execute(
        delete(ExtractedField).where(ExtractedField.document_id == document.id)
    )
    for candidate in candidates:
        # Classification above still sees the field key, but the number itself
        # has no use in the database: Aadhaar is entered only at the portal, and
        # nothing downstream reads this value. Store a marker so the fact that
        # the line was recognised survives without the twelve digits at rest.
        value = REDACTED if candidate.field_key == "aadhaar_number" else candidate.value
        db.add(
            ExtractedField(
                document_id=document.id,
                field_key=candidate.field_key,
                value=value,
                confidence=candidate.confidence,
                locator=candidate.locator,
            )
        )
    document.classification = classify(candidates)
    document.status = DocumentStatus.PROCESSED
    document.note = None
    document.processed_at = utcnow()
    await db.flush()
