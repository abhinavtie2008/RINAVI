import uuid

from pydantic import BaseModel, ConfigDict, EmailStr, Field

from app.core.timestamps import UtcDatetime
from app.modules.consent.schemas import ConsentRecordOut


class DevSigninRequest(BaseModel):
    email: EmailStr


class PilotInviteConsumeRequest(BaseModel):
    # Full token from the invite fragment. Deliberately no schema constraints:
    # an empty, malformed or oversized token must reach the same generic 401,
    # not a 422 whose validation body echoes the credential back.
    token: str


class AuthModeOut(BaseModel):
    dev_signin_enabled: bool
    pilot_invites_enabled: bool
    passkeys_enabled: bool


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    email: str
    display_name: str
    created_at: UtcDatetime


class AccountExport(BaseModel):
    user: UserOut
    consent_records: list[ConsentRecordOut]


class PasskeyFinishRequest(BaseModel):
    # The challenge is a 32-character urlsafe token; the credential is a
    # base64url-encoded WebAuthn response (a few KiB at most).
    challenge_id: str = Field(max_length=128)
    credential: str = Field(max_length=16 * 1024)
