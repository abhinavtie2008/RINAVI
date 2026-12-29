import base64
import json

import pytest
from httpx import ASGITransport, AsyncClient, Cookies

from app.main import app


def b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode().rstrip("=")


def make_client() -> AsyncClient:
    return AsyncClient(
        transport=ASGITransport(app=app),
        base_url="http://test",
        cookies=Cookies(),
    )


async def sign_in(client: AsyncClient, email: str) -> None:
    response = await client.post("/api/v1/auth/dev-signin", json={"email": email})
    assert response.status_code == 200


async def test_register_begin_requires_auth() -> None:
    async with make_client() as client:
        response = await client.post("/api/v1/auth/passkey/register/begin")
        assert response.status_code == 401


async def test_register_begin_returns_webauthn_options() -> None:
    async with make_client() as client:
        await sign_in(client, "citizen@example.com")
        response = await client.post("/api/v1/auth/passkey/register/begin")
        assert response.status_code == 200
        body = response.json()
        assert body["challenge_id"]
        options = body["options"]
        assert options["rp"]["id"] == "localhost"
        assert options["rp"]["name"] == "RINAVI"
        assert options["user"]["name"] == "citizen@example.com"
        assert options["authenticatorSelection"]["residentKey"] == "required"
        assert "challenge" in options


async def test_register_finish_with_unknown_challenge_fails_closed() -> None:
    async with make_client() as client:
        await sign_in(client, "citizen@example.com")
        response = await client.post(
            "/api/v1/auth/passkey/register/finish",
            json={"challenge_id": "never-issued", "credential": "{}"},
        )
        assert response.status_code == 400


async def test_register_finish_with_garbage_credential_fails_closed() -> None:
    async with make_client() as client:
        await sign_in(client, "citizen@example.com")
        begin = await client.post("/api/v1/auth/passkey/register/begin")
        challenge_id = begin.json()["challenge_id"]
        response = await client.post(
            "/api/v1/auth/passkey/register/finish",
            json={"challenge_id": challenge_id, "credential": "not json"},
        )
        assert response.status_code == 400


async def test_login_begin_returns_webauthn_options() -> None:
    async with make_client() as client:
        response = await client.post("/api/v1/auth/passkey/login/begin")
        assert response.status_code == 200
        body = response.json()
        assert body["challenge_id"]
        options = body["options"]
        assert options["rpId"] == "localhost"
        assert "challenge" in options


async def test_login_finish_with_malformed_credential_returns_400() -> None:
    async with make_client() as client:
        begin = await client.post("/api/v1/auth/passkey/login/begin")
        challenge_id = begin.json()["challenge_id"]
        response = await client.post(
            "/api/v1/auth/passkey/login/finish",
            json={
                "challenge_id": challenge_id,
                "credential": json.dumps(
                    {
                        "id": "unknown-credential",
                        "rawId": "unknown-credential",
                        "type": "public-key",
                        "response": {},
                    }
                ),
            },
        )
        assert response.status_code == 400


async def test_login_finish_with_unknown_valid_credential_returns_401() -> None:
    async with make_client() as client:
        begin = await client.post("/api/v1/auth/passkey/login/begin")
        challenge_id = begin.json()["challenge_id"]
        raw_id = b64url(b"unknown-credential")
        response = await client.post(
            "/api/v1/auth/passkey/login/finish",
            json={
                "challenge_id": challenge_id,
                "credential": json.dumps(
                    {
                        "id": raw_id,
                        "rawId": raw_id,
                        "type": "public-key",
                        "response": {
                            "clientDataJSON": b64url(b'{"type":"webauthn.get"}'),
                            "authenticatorData": b64url(b"\x00" * 37),
                            "signature": b64url(b"\x00" * 64),
                        },
                    }
                ),
            },
        )
        assert response.status_code == 401


async def test_register_finish_emits_audit_event(monkeypatch) -> None:
    from types import SimpleNamespace

    from sqlalchemy import select

    from app.core.db import async_session_factory
    from app.modules.audit.models import AuditEvent
    from app.modules.identity import webauthn
    from app.modules.identity.models import Credential

    monkeypatch.setattr(
        webauthn,
        "verify_registration",
        lambda challenge_id, credential: SimpleNamespace(
            credential_id=b"registered-credential",
            credential_public_key=b"registered-public-key",
            sign_count=0,
        ),
    )

    async with make_client() as client:
        signin = await client.post(
            "/api/v1/auth/dev-signin", json={"email": "citizen@example.com"}
        )
        user_id = signin.json()["id"]
        begin = await client.post("/api/v1/auth/passkey/register/begin")
        challenge_id = begin.json()["challenge_id"]
        response = await client.post(
            "/api/v1/auth/passkey/register/finish",
            json={"challenge_id": challenge_id, "credential": "{}"},
        )
        assert response.status_code == 201

    async with async_session_factory() as db:
        events = (await db.execute(select(AuditEvent))).scalars().all()
        registered = [
            e for e in events if e.action == "identity.passkey_registered"
        ]
        assert len(registered) == 1
        assert str(registered[0].actor_user_id) == user_id
        assert registered[0].resource_type == "credential"
        # The audit row names the stored record by its own id, never the
        # authenticator's (possibly very long) credential id.
        stored = (
            await db.execute(
                select(Credential).where(
                    Credential.credential_id == b64url(b"registered-credential")
                )
            )
        ).scalar_one()
        assert registered[0].resource_id == str(stored.id)


async def test_login_finish_emits_audit_event(monkeypatch) -> None:
    import uuid as uuidlib
    from types import SimpleNamespace

    from sqlalchemy import select

    import app.modules.identity.routes as identity_routes
    from app.core.db import async_session_factory
    from app.modules.audit.models import AuditEvent
    from app.modules.identity import webauthn
    from app.modules.identity.models import Credential

    async with make_client() as client:
        signin = await client.post(
            "/api/v1/auth/dev-signin", json={"email": "citizen@example.com"}
        )
        user_id = uuidlib.UUID(signin.json()["id"])

    async with async_session_factory() as db:
        db.add(
            Credential(
                user_id=user_id,
                credential_id=b64url(b"login-credential"),
                public_key="public-key",
                sign_count=0,
            )
        )
        await db.commit()

    monkeypatch.setattr(
        identity_routes,
        "parse_authentication_credential_json",
        lambda credential: SimpleNamespace(raw_id=b"login-credential"),
    )
    monkeypatch.setattr(
        webauthn, "verify_authentication", lambda challenge_id, credential, stored: 1
    )

    async with make_client() as client:
        begin = await client.post("/api/v1/auth/passkey/login/begin")
        challenge_id = begin.json()["challenge_id"]
        response = await client.post(
            "/api/v1/auth/passkey/login/finish",
            json={"challenge_id": challenge_id, "credential": "{}"},
        )
        assert response.status_code == 200

    async with async_session_factory() as db:
        events = (await db.execute(select(AuditEvent))).scalars().all()
        signed_in = [e for e in events if e.action == "identity.signed_in"]
        passkey_signins = [
            e for e in signed_in if e.details.get("method") == "passkey"
        ]
        assert len(passkey_signins) == 1
        assert str(passkey_signins[0].actor_user_id) == str(user_id)
        assert passkey_signins[0].resource_id == str(user_id)


async def test_register_finish_reports_a_duplicate_credential(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # A retried or racing finish hits the unique credential_id. It is a 409,
    # not a 500, and the registration is not audited twice.
    import types
    import uuid as uuidlib

    from sqlalchemy import select

    from app.core.db import async_session_factory
    from app.modules.audit.models import AuditEvent
    from app.modules.identity import webauthn
    from app.modules.identity.models import Credential

    async with make_client() as client:
        signin = await client.post(
            "/api/v1/auth/dev-signin", json={"email": "citizen@example.com"}
        )
        user_id = uuidlib.UUID(signin.json()["id"])

    async with async_session_factory() as db:
        db.add(
            Credential(
                user_id=user_id,
                credential_id=b64url(b"duplicate-credential"),
                public_key="public-key",
                sign_count=0,
            )
        )
        await db.commit()

    monkeypatch.setattr(
        webauthn,
        "verify_registration",
        lambda challenge_id, credential: types.SimpleNamespace(
            credential_id=b"duplicate-credential",
            credential_public_key=b"public-key",
            sign_count=0,
        ),
    )

    async with make_client() as client:
        await sign_in(client, "citizen@example.com")
        begin = await client.post("/api/v1/auth/passkey/register/begin")
        response = await client.post(
            "/api/v1/auth/passkey/register/finish",
            json={
                "challenge_id": begin.json()["challenge_id"],
                "credential": "{}",
            },
        )
        assert response.status_code == 409

    async with async_session_factory() as db:
        events = (await db.execute(select(AuditEvent))).scalars().all()
        registered = [
            e for e in events if e.action == "identity.passkey_registered"
        ]
        assert registered == []


async def test_login_finish_rejects_oversized_challenge_id() -> None:
    async with make_client() as client:
        response = await client.post(
            "/api/v1/auth/passkey/login/finish",
            json={"challenge_id": "x" * 129, "credential": "{}"},
        )
        assert response.status_code == 422


async def test_login_finish_rejects_oversized_credential() -> None:
    async with make_client() as client:
        response = await client.post(
            "/api/v1/auth/passkey/login/finish",
            json={"challenge_id": "x", "credential": "x" * (16 * 1024 + 1)},
        )
        assert response.status_code == 422


async def test_a_long_credential_id_and_a_large_counter_register_and_are_audited(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # 91 raw bytes encode to 122 characters: valid for the credentials table
    # (512) but longer than the audit resource_id column (120). PostgreSQL
    # enforces both limits, so the whole suite running there is the proof; the
    # counter is past a 32-bit signed INTEGER for the same reason.
    from types import SimpleNamespace

    from sqlalchemy import select

    from app.core.db import async_session_factory
    from app.modules.audit.models import AuditEvent
    from app.modules.identity import webauthn
    from app.modules.identity.models import Credential

    raw_id = bytes(range(91))
    assert len(b64url(raw_id)) == 122
    monkeypatch.setattr(
        webauthn,
        "verify_registration",
        lambda challenge_id, credential: SimpleNamespace(
            credential_id=raw_id,
            credential_public_key=b"registered-public-key",
            sign_count=3_000_000_000,
        ),
    )

    async with make_client() as client:
        await sign_in(client, "citizen@example.com")
        begin = await client.post("/api/v1/auth/passkey/register/begin")
        response = await client.post(
            "/api/v1/auth/passkey/register/finish",
            json={"challenge_id": begin.json()["challenge_id"], "credential": "{}"},
        )
        assert response.status_code == 201

    async with async_session_factory() as db:
        stored = (await db.execute(select(Credential))).scalar_one()
        assert stored.credential_id == b64url(raw_id)
        assert stored.sign_count == 3_000_000_000
        audit = (
            await db.execute(
                select(AuditEvent).where(
                    AuditEvent.action == "identity.passkey_registered"
                )
            )
        ).scalar_one()
        assert audit.resource_id == str(stored.id)
        assert len(audit.resource_id) <= 120
