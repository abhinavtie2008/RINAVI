import json
import uuid
from datetime import timedelta

import pytest
from httpx import ASGITransport, AsyncClient, Cookies, Response
from sqlalchemy import func, select

from app.core.config import get_settings
from app.core.db import async_session_factory
from app.main import app
from app.modules.audit.models import AuditEvent
from app.modules.identity import service
from app.modules.identity.models import PilotInvite, Session, User, utcnow

API = "/api/v1"


def make_client() -> AsyncClient:
    return AsyncClient(
        transport=ASGITransport(app=app), base_url="http://test", cookies=Cookies()
    )


@pytest.fixture
def pilot_mode(monkeypatch: pytest.MonkeyPatch) -> None:
    settings = get_settings()
    monkeypatch.setattr(settings, "pilot_invites_enabled", True)
    # The real Settings validator forbids both; the route guard is what this
    # fixture exercises when a stale process has both flags set.
    monkeypatch.setattr(settings, "dev_signin_enabled", False)


async def issue(label: str = "P07", *, reissued: bool = False):
    async with async_session_factory() as db:
        invite, token = await service.issue_pilot_invite(db, label, reissued=reissued)
        await db.commit()
        return invite, token


async def consume(client: AsyncClient, token: str) -> Response:
    return await client.post(
        f"{API}/auth/pilot-invite/consume", json={"token": token}
    )


def assert_rate_limited(response: Response) -> None:
    assert response.status_code == 429
    assert "retry-after" in response.headers


async def test_invite_session_is_short_lived(pilot_mode: None) -> None:
    _, token = await issue("P08")
    before = utcnow()
    async with make_client() as client:
        response = await consume(client, token)
        assert response.status_code == 200
        ttl = get_settings().pilot_session_ttl_hours
        assert f"Max-Age={ttl * 3600}" in response.headers["set-cookie"]
        user_id = uuid.UUID(response.json()["id"])

    async with async_session_factory() as db:
        sessions = (
            (await db.execute(select(Session).where(Session.user_id == user_id)))
            .scalars()
            .all()
        )
    assert len(sessions) == 1
    lifetime = sessions[0].expires_at - before
    assert lifetime <= timedelta(hours=ttl, minutes=1)
    assert lifetime < timedelta(hours=get_settings().session_ttl_hours)


async def test_invite_creates_a_synthetic_identity_and_a_session(
    pilot_mode: None,
) -> None:
    invite, token = await issue("P07")
    async with make_client() as client:
        response = await consume(client, token)
        assert response.status_code == 200
        body = response.json()
        assert body["email"] == "pilot+p07@rinavi.test"
        assert body["display_name"] == "Pilot P07"
        assert "rinavi_session" in response.cookies

        me = await client.get(f"{API}/auth/me")
        assert me.status_code == 200
        assert me.json()["id"] == body["id"]

    async with async_session_factory() as db:
        stored = await db.get(PilotInvite, invite.id)
        assert stored is not None
        assert stored.consumed_at is not None
        assert stored.user_id is not None
        assert stored.token_hash != token
        assert stored.token_hash == service.hash_token(token)
        # The table has no column that can hold the plaintext token.
        assert token not in json.dumps(
            {column.name: getattr(stored, column.name) for column in stored.__table__.columns},
            default=str,
        )


async def test_invite_cannot_be_replayed(pilot_mode: None) -> None:
    _, token = await issue()
    async with make_client() as client:
        assert (await consume(client, token)).status_code == 200
        replay = await consume(client, token)
        assert replay.status_code == 401
        assert replay.json()["detail"] == "Invite is invalid or has expired"

    async with async_session_factory() as db:
        sessions = await db.execute(select(func.count()).select_from(Session))
        assert sessions.scalar_one() == 1


async def test_expired_invite_is_rejected(pilot_mode: None) -> None:
    invite, token = await issue()
    async with async_session_factory() as db:
        stored = await db.get(PilotInvite, invite.id)
        assert stored is not None
        stored.expires_at = utcnow() - timedelta(seconds=1)
        await db.commit()

    async with make_client() as client:
        response = await consume(client, token)
    assert response.status_code == 401


async def test_revoked_invite_is_rejected(pilot_mode: None) -> None:
    _, token = await issue()
    async with async_session_factory() as db:
        invites, sessions = await service.revoke_pilot_label(db, "P07")
        await db.commit()
    assert invites == 1
    assert sessions == 0

    async with make_client() as client:
        assert (await consume(client, token)).status_code == 401


async def test_revoke_ends_a_consumed_session_immediately(pilot_mode: None) -> None:
    _, token = await issue()
    async with make_client() as client:
        assert (await consume(client, token)).status_code == 200
        assert (await client.get(f"{API}/auth/me")).status_code == 200

        async with async_session_factory() as db:
            invites, sessions = await service.revoke_pilot_label(db, "P07")
            await db.commit()
        assert invites == 1
        assert sessions == 1

        assert (await client.get(f"{API}/auth/me")).status_code == 401


async def test_reissue_invalidates_the_old_link_but_reuses_the_identity(
    pilot_mode: None,
) -> None:
    _, first = await issue("P07")
    _, second = await issue("P07", reissued=True)

    async with make_client() as first_client:
        assert (await consume(first_client, first)).status_code == 401
    async with make_client() as second_client:
        response = await consume(second_client, second)
        assert response.status_code == 200
        assert response.json()["email"] == "pilot+p07@rinavi.test"

    async with async_session_factory() as db:
        users = await db.execute(select(func.count()).select_from(User))
        assert users.scalar_one() == 1
        actions = (
            await db.execute(select(AuditEvent.action).order_by(AuditEvent.created_at))
        ).scalars().all()
        assert "identity.pilot_invite_reissued" in actions
        assert actions.count("identity.pilot_invite_revoked") == 1


def test_label_is_recovered_only_from_a_synthetic_address() -> None:
    assert service.pilot_label_from_email("pilot+p07@rinavi.test") == "P07"
    assert service.pilot_label_from_email("citizen@example.com") is None
    assert service.pilot_label_from_email("pilot+p07@example.com") is None


async def test_labels_collapse_case_so_one_label_cannot_make_two_identities(
    pilot_mode: None,
) -> None:
    _, first = await issue("p07")
    _, second = await issue("P07", reissued=True)
    async with make_client() as first_client:
        assert (await consume(first_client, first)).status_code == 401
    async with make_client() as client:
        response = await consume(client, second)
        assert response.status_code == 200
        assert response.json()["email"] == "pilot+p07@rinavi.test"

    async with async_session_factory() as db:
        users = await db.execute(select(func.count()).select_from(User))
        assert users.scalar_one() == 1


async def test_invite_route_is_closed_when_the_flag_is_off(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _, token = await issue()
    monkeypatch.setattr(get_settings(), "pilot_invites_enabled", False)

    async with make_client() as client:
        response = await consume(client, token)
    assert response.status_code == 404

    async with async_session_factory() as db:
        stored = (await db.execute(select(PilotInvite))).scalar_one()
        assert stored.consumed_at is None


async def test_dev_signin_is_refused_outside_development_even_if_forced(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    settings = get_settings()
    monkeypatch.setattr(settings, "environment", "production")
    monkeypatch.setattr(settings, "dev_signin_enabled", True)
    monkeypatch.setattr(settings, "pilot_invites_enabled", False)

    async with make_client() as client:
        response = await client.post(
            f"{API}/auth/dev-signin", json={"email": "citizen@example.com"}
        )
    assert response.status_code == 404
    assert "set-cookie" not in response.headers


async def test_invite_mode_disables_passkey_sign_in_and_registration(
    pilot_mode: None,
) -> None:
    _, token = await issue()
    async with make_client() as client:
        assert (await client.post(f"{API}/auth/passkey/login/begin")).status_code == 404
        assert (await consume(client, token)).status_code == 200
        assert (await client.post(f"{API}/auth/passkey/register/begin")).status_code == 404


async def test_pilot_mode_reports_the_closed_shape(pilot_mode: None) -> None:
    async with make_client() as client:
        response = await client.get(f"{API}/auth/mode")
    assert response.json() == {
        "dev_signin_enabled": False,
        "pilot_invites_enabled": True,
        "passkeys_enabled": False,
    }


async def test_each_label_can_only_reach_its_own_data(pilot_mode: None) -> None:
    _, p07 = await issue("P07")
    _, p08 = await issue("P08")
    async with make_client() as first:
        assert (await consume(first, p07)).status_code == 200
        grant = await first.post(
            f"{API}/consent/grants", json={"purpose": "applications.preparation"}
        )
        assert grant.status_code == 201
        own_export = await first.get(f"{API}/auth/export")
        assert len(own_export.json()["consent_records"]) == 1

    async with make_client() as second:
        assert (await consume(second, p08)).status_code == 200
        other_export = await second.get(f"{API}/auth/export")
        assert other_export.json()["consent_records"] == []


async def test_invite_audit_rows_carry_the_label_but_not_the_token(
    pilot_mode: None,
) -> None:
    _, token = await issue()
    async with make_client() as client:
        assert (await consume(client, token)).status_code == 200

    async with async_session_factory() as db:
        events = (await db.execute(select(AuditEvent))).scalars().all()
        issued = next(e for e in events if e.action == "identity.pilot_invite_issued")
        signed_in = next(e for e in events if e.action == "identity.signed_in")
        assert issued.actor_user_id is None
        assert issued.details["label"] == "P07"
        assert signed_in.details == {"method": "pilot_invite", "label": "P07"}
        serialized = json.dumps([event.details for event in events])
        assert token not in serialized
        assert "pilot+p07@rinavi.test" not in serialized


async def test_sign_out_does_not_restore_the_invite(pilot_mode: None) -> None:
    _, token = await issue()
    async with make_client() as client:
        assert (await consume(client, token)).status_code == 200
        assert (await client.post(f"{API}/auth/logout")).status_code == 204
        # Signing out does not put the burned invite back in circulation.
        assert (await consume(client, token)).status_code == 401


async def test_account_wipe_removes_the_invite_row(pilot_mode: None) -> None:
    _, token = await issue("P08")
    async with make_client() as client:
        assert (await consume(client, token)).status_code == 200
        # A fresh invite for the same label, not yet consumed, has no user_id.
        await issue("P08")
        assert (await client.delete(f"{API}/auth/account")).status_code == 204

    async with async_session_factory() as db:
        assert (
            await db.execute(select(func.count()).select_from(User))
        ).scalar_one() == 0
        assert (
            await db.execute(select(func.count()).select_from(PilotInvite))
        ).scalar_one() == 0
        assert (
            await db.execute(select(func.count()).select_from(Session))
        ).scalar_one() == 0


async def test_an_oversized_token_gets_the_same_generic_401(
    pilot_mode: None,
) -> None:
    async with make_client() as client:
        token = "x" * 300
        response = await consume(client, token)
        assert response.status_code == 401
        assert response.json()["detail"] == "Invite is invalid or has expired"
        assert token not in response.text


async def test_invite_consumption_is_rate_limited_per_ip(pilot_mode: None) -> None:
    async with make_client() as client:
        for _ in range(10):
            assert (await consume(client, "not-a-real-token")).status_code == 401
        assert_rate_limited(await consume(client, "not-a-real-token"))
