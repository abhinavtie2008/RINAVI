import base64
from functools import lru_cache
from pathlib import Path
from urllib.parse import urlparse

from pydantic import Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_BACKEND_DIR = Path(__file__).resolve().parent.parent.parent
_STORAGE_KEY_BYTES = 32
# The rate-limit stores this app is built and tested for. limits accepts more
# (memcached, mongodb, ...), but a typo such as "redi://" would otherwise
# surface as a stack trace on the first request instead of at startup.
_RATE_LIMIT_STORE_SCHEMES = frozenset({"memory", "redis", "rediss", "redis+unix"})


def _decode_storage_key(raw: str, source: str) -> bytes:
    compact = raw.strip()
    padded = compact + "=" * (-len(compact) % 4)
    try:
        key = base64.b64decode(padded, altchars=b"-_", validate=True)
    except ValueError as exc:
        raise ValueError(f"{source} is not valid base64") from exc
    if len(key) != _STORAGE_KEY_BYTES:
        raise ValueError(
            f"{source} must decode to exactly {_STORAGE_KEY_BYTES} bytes, got {len(key)}"
        )
    return key


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="RINAVI_",
        env_file=".env",
        # Invalid values would otherwise appear verbatim in the text of a
        # startup ValidationError. This is not sufficient on its own for the
        # storage key (see the field below), but it keeps every other secret
        # out of a traceback.
        hide_input_in_errors=True,
    )

    app_name: str = "RINAVI"
    environment: str = "production"
    api_v1_prefix: str = "/api/v1"
    database_url: str = f"sqlite+aiosqlite:///{_BACKEND_DIR.as_posix()}/rinavi.db"
    storage_dir: str = f"{_BACKEND_DIR.as_posix()}/data/vault"
    log_level: str = "INFO"

    # Document blobs are authenticated ciphertext at rest (item 101). Set one
    # of these to a base64-encoded 32-byte key; outside development the app
    # refuses to start without one. Prefer the file when the key lives on the
    # host, because process environment variables can be read by other local
    # users and end up in crash reports.
    #
    # SecretStr keeps the value out of repr(), model_dump() and the text of a
    # validation error. A model-level validator still records the raw input in
    # ValidationError.errors()[0]["input"], so never serialise errors() from a
    # Settings construction: log the field path and the message instead.
    storage_encryption_key: SecretStr | None = Field(default=None, repr=False)
    storage_encryption_key_file: str | None = None

    cookie_name: str = "rinavi_session"
    cookie_secure: bool = False
    session_ttl_hours: int = 24 * 7
    # Dev sign-in is a sign-in bypass, so it is opt-in even in development:
    # a forgotten env file must not quietly enable it.
    dev_signin_enabled: bool = False
    # D10/#103: the pilot's only sign-in is a host-issued, single-use invite.
    # It is a separate switch from dev sign-in and the two cannot be on
    # together; defaulting to false keeps an unconfigured deployment closed.
    pilot_invites_enabled: bool = False
    # The invite link is assembled on the host. The fragment (#token=...) is
    # deliberately appended by the CLI, so the token never reaches an HTTP log.
    pilot_invite_base_url: str = "http://localhost:3000"
    # A pilot session lasts one supervised call, not a week. A participant
    # whose session lapses early gets a re-issued invite; the wipe removes the
    # rest. Only sessions created from an invite use this value.
    pilot_session_ttl_hours: int = Field(default=4, gt=0)
    cors_origins: list[str] = ["http://localhost:3000"]
    consent_policy_version: str = "1.0"

    webauthn_rp_id: str = "localhost"
    webauthn_origin: str = "http://localhost:3000"
    webauthn_rp_name: str = "RINAVI"

    # slowapi/limits syntax. The global budget covers every request; the
    # per-route values are applied by the endpoint decorators.
    #
    # rate_limit_default is a per-IP ceiling, so it has to fit everybody who
    # shares one connection (a household, an office, a CSC counter).
    # rate_limit_session is the per-citizen budget: without a separate cap one
    # person's session could spend the whole IP allowance.
    rate_limit_default: str = "1200/hour"
    rate_limit_session: str = "200/hour"
    rate_limit_dev_signin: str = "5/minute"
    rate_limit_pilot_invite: str = "10/minute"
    rate_limit_passkey_begin: str = "10/minute"
    rate_limit_passkey_finish: str = "20/minute"
    rate_limit_upload: str = "30/hour"
    rate_limit_document_content: str = "100/hour"
    rate_limit_export: str = "20/hour"
    # memory:// is per-process. Set a shared backend (for example
    # redis://redis:6379/0, or rediss:// for TLS) when running more than one
    # worker or instance. A Redis password belongs in this URI and nowhere in
    # a log: validation errors never echo it (hide_input_in_errors above).
    rate_limit_storage_uri: str = "memory://"
    # PDFs are parsed in a child process that is killed at a hard timeout and
    # capped in memory (modules/documents/pdf_worker.py). Turning it off parses
    # in a thread of the app process instead, which cannot be stopped; that is
    # for debugging and for tests that patch the parser in-process.
    pdf_parse_isolated: bool = True
    # Address-space cap for the child, in MB (Linux only; elsewhere the hard
    # timeout still applies). pypdf plus a 100-page document needs far less.
    pdf_parse_memory_mb: int = Field(default=1024, ge=128, le=8192)
    # How many parse children may run at once. Each can hold its memory cap,
    # so a burst of uploads must not turn into a burst of processes.
    pdf_parse_max_concurrent: int = Field(default=2, ge=1, le=16)
    # Only enable behind a trusted reverse proxy that overwrites
    # X-Forwarded-For; otherwise clients can spoof their rate-limit key.
    trust_proxy_headers: bool = False

    def storage_key(self) -> bytes | None:
        """The decoded 32-byte blob key, or None when encryption is unset."""
        if self.storage_encryption_key is not None:
            return _decode_storage_key(
                self.storage_encryption_key.get_secret_value(),
                "RINAVI_STORAGE_ENCRYPTION_KEY",
            )
        if self.storage_encryption_key_file is not None:
            path = Path(self.storage_encryption_key_file)
            try:
                raw = path.read_text(encoding="utf-8")
            except OSError as exc:
                raise ValueError(
                    "RINAVI_STORAGE_ENCRYPTION_KEY_FILE cannot be read: "
                    f"{exc.strerror or exc}"
                ) from exc
            return _decode_storage_key(raw, "RINAVI_STORAGE_ENCRYPTION_KEY_FILE")
        return None

    @field_validator("rate_limit_storage_uri")
    @classmethod
    def _supported_rate_limit_store(cls, value: str) -> str:
        scheme, separator, _ = value.partition("://")
        if not separator or scheme.lower() not in _RATE_LIMIT_STORE_SCHEMES:
            raise ValueError(
                "rate_limit_storage_uri must start with one of "
                + ", ".join(f"{s}://" for s in sorted(_RATE_LIMIT_STORE_SCHEMES))
            )
        return value

    @model_validator(mode="after")
    def _reject_unsafe_production(self) -> "Settings":
        # An omitted RINAVI_ENVIRONMENT falls back to "production", which then
        # trips one of the checks below. Those messages name a secondary
        # problem (for example "dev sign-in must be disabled outside
        # development") and send whoever is deploying to the wrong variable.
        # Name the actual cause first.
        if "environment" not in self.model_fields_set:
            raise ValueError(
                "RINAVI_ENVIRONMENT is not set. Set it explicitly to "
                "development, test or production; it no longer defaults to "
                "development."
            )
        # Both are sign-in bypasses. Running them together would leave the
        # invite gate optional, which is exactly the failure D10 closes.
        if self.dev_signin_enabled and self.pilot_invites_enabled:
            raise ValueError(
                "dev sign-in and pilot invites cannot both be enabled; "
                "the pilot's only sign-in is a host-issued invite"
            )
        if self.environment in {"development", "test"}:
            return self
        if self.dev_signin_enabled:
            raise ValueError("dev sign-in must be disabled outside development")
        if self.pilot_invites_enabled and not self.pilot_invite_base_url.startswith(
            "https://"
        ):
            raise ValueError(
                "pilot_invite_base_url must use https outside development"
            )
        if not self.cookie_secure:
            raise ValueError("cookie_secure must be true outside development")
        if not self.webauthn_origin.startswith("https://"):
            raise ValueError("webauthn_origin must use https outside development")
        # The RP ID must be the origin's host or a parent domain of it, or the
        # browser refuses every passkey ceremony. The default is "localhost", so
        # a deployment that sets only the origin would otherwise start cleanly
        # and fail at the first sign-in.
        host = urlparse(self.webauthn_origin).hostname or ""
        rp_id = self.webauthn_rp_id.lower()
        if host != rp_id and not host.endswith(f".{rp_id}"):
            raise ValueError(
                "webauthn_rp_id must match the host of webauthn_origin "
                f"(or be a parent domain of it); got {self.webauthn_rp_id!r} "
                f"for {self.webauthn_origin!r}"
            )
        return self

    @model_validator(mode="after")
    def _require_storage_encryption(self) -> "Settings":
        if self.storage_encryption_key is not None and self.storage_encryption_key_file:
            raise ValueError(
                "set only one of RINAVI_STORAGE_ENCRYPTION_KEY and "
                "RINAVI_STORAGE_ENCRYPTION_KEY_FILE"
            )
        if self.storage_key() is None and self.environment not in {"development", "test"}:
            raise ValueError(
                "document blobs must be encrypted outside development: set "
                "RINAVI_STORAGE_ENCRYPTION_KEY or RINAVI_STORAGE_ENCRYPTION_KEY_FILE"
            )
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()
