import uuid

from pydantic import BaseModel, ConfigDict

from app.core.timestamps import UtcDatetime


class DocumentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    original_filename: str
    content_type: str
    size_bytes: int
    status: str
    classification: str | None
    note: str | None
    created_at: UtcDatetime
    processed_at: UtcDatetime | None


class ExtractedFieldOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    field_key: str
    value: str
    confidence: str
    locator: str
