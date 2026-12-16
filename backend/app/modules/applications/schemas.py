import uuid
from typing import Any

from pydantic import BaseModel, Field

from app.core.timestamps import UtcDatetime


class DraftValueOut(BaseModel):
    value: str
    origin: str
    # True when the citizen deliberately typed their own value for a field that
    # is bound to the profile, instead of using the confirmed profile value.
    overrides_profile: bool = False


class ValidationIssueOut(BaseModel):
    code: str
    field_id: str | None
    group_id: str | None
    document_id: str | None
    message: str


class AdvisoryOut(BaseModel):
    """A non-blocking note tied to an official source. Never stops a finish."""

    code: str
    field_id: str | None
    message: str
    source_title: str
    source_url: str
    checked_on: str


class DraftOut(BaseModel):
    id: uuid.UUID
    service_slug: str
    service_name: str
    pack_version: str
    template_snapshot: dict[str, Any]
    values: dict[str, DraftValueOut]
    document_links: dict[str, list[str]]
    declaration_confirmed: bool
    validation: list[ValidationIssueOut]
    advisories: list[AdvisoryOut] = []
    created_at: UtcDatetime
    updated_at: UtcDatetime


class DraftCreateIn(BaseModel):
    service_slug: str = Field(max_length=80)


class FieldUpdateIn(BaseModel):
    value: str = Field(max_length=500)
    # Set only when the citizen chose to use their own value for a profile-bound
    # field. Without it, a typed value that differs from a confirmed profile
    # value is still reported as value_not_source_linked.
    override_profile: bool = False


class DocumentLinkIn(BaseModel):
    group_id: str = Field(max_length=80)


class DeclarationIn(BaseModel):
    confirmed: bool


class ExportOut(BaseModel):
    text: str
