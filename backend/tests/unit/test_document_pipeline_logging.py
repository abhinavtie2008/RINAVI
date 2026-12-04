import logging

import pytest

from app.core.db import async_session_factory
from app.modules.documents import pipeline
from app.modules.identity import service as identity_service
from app.modules.vault.models import Document, DocumentStatus
from app.modules.vault.storage import StorageDecryptionError


class FakeStorage:
    def read(self, user_id: object, document_id: object) -> bytes:
        return b"%PDF-1.7 fake content"

    def save(self, user_id: object, document_id: object, data: bytes) -> None:
        pass

    def delete(self, user_id: object, document_id: object) -> None:
        pass

    def purge_user(self, user_id: object) -> None:
        pass


class UnreadableStorage(FakeStorage):
    def read(self, user_id: object, document_id: object) -> bytes:
        raise StorageDecryptionError("document blob failed authentication")


async def test_unreadable_encrypted_blob_marks_the_document_instead_of_raising() -> None:
    # A rotated key or a modified blob raises StorageEncryptionError, which is
    # not an OSError and used to escape as a 500 on upload retry.
    async with async_session_factory() as db:
        user = await identity_service.get_or_create_user(db, "citizen@example.com")
        await db.commit()
        document = Document(
            user_id=user.id,
            original_filename="sealed.pdf",
            content_type="application/pdf",
            size_bytes=0,
        )
        db.add(document)
        await db.flush()

        await pipeline.process_document(db, UnreadableStorage(), document)

        assert document.status == DocumentStatus.NEEDS_ATTENTION
        assert document.note == "content_unavailable"


async def test_extraction_failure_logs_reason_and_marks_document(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    def boom(_data: bytes) -> str:
        raise ValueError("pdf parse failed")

    monkeypatch.setattr(pipeline, "extract_text_from_pdf", boom)
    caplog.set_level(logging.ERROR)

    async with async_session_factory() as db:
        user = await identity_service.get_or_create_user(db, "citizen@example.com")
        await db.commit()
        document = Document(
            user_id=user.id,
            original_filename="broken.pdf",
            content_type="application/pdf",
            size_bytes=0,
        )
        db.add(document)
        await db.flush()
        document_id = str(document.id)

        await pipeline.process_document(db, FakeStorage(), document)
        await db.commit()

        assert document.status == DocumentStatus.NEEDS_ATTENTION
        assert document.note == "extraction_failed: ValueError"

    messages = [
        r.getMessage() for r in caplog.records if r.levelno >= logging.ERROR
    ]
    assert any(
        "Document processing failed" in message
        and document_id in message
        and "ValueError" in message
        for message in messages
    )
    # Parser messages can contain untrusted document text.
    assert not any("pdf parse failed" in message for message in messages)
