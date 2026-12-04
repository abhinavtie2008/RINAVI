import uuid
from typing import Annotated

from pydantic import (
    BaseModel,
    ConfigDict,
    StringConstraints,
    computed_field,
    field_validator,
)

from app.core.config import get_settings
from app.core.timestamps import UtcDatetime
from app.modules.consent.purposes import CONSENT_PURPOSES

_ACCEPTED_PURPOSES = ", ".join(CONSENT_PURPOSES)


class ConsentGrantRequest(BaseModel):
    purpose: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)
    ]

    @field_validator("purpose")
    @classmethod
    def _must_be_a_documented_purpose(cls, value: str) -> str:
        # Only the four purposes in docs/compliance/data-map.md §4 may be
        # granted. Anything else would be a row the reviewer's data map does
        # not describe, so refuse it here rather than store it.
        if value not in CONSENT_PURPOSES:
            raise ValueError(
                f"Unknown consent purpose. Accepted values: {_ACCEPTED_PURPOSES}"
            )
        return value


class ConsentRecordOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    purpose: str
    policy_version: str
    granted_at: UtcDatetime
    withdrawn_at: UtcDatetime | None

    @computed_field
    @property
    def is_current_policy(self) -> bool:
        """Whether this grant is for the policy version in force now.

        The consent guard only honours grants for the current version, so the
        web app reads this instead of treating every unwithdrawn grant as live.
        """
        return self.policy_version == get_settings().consent_policy_version
