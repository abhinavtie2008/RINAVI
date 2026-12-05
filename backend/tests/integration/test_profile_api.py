import uuid

from httpx import ASGITransport, AsyncClient, Cookies
from sqlalchemy import select

from app.core.db import async_session_factory
from app.main import app
from app.modules.audit.models import AuditEvent
from app.modules.identity.models import User
from app.modules.profile.models import ProfileStatus, ProfileValue

API = "/api/v1"

INCOME_TEXT = (
    "Applicant Name: Asha Devi\n"
    "Father's Name: Rajesh Devi\n"
    "Date of Birth: 12/03/1994\n"
    "Gender: Female\n"
    "Address: 14, Nehru Colony, Example Nagar\n"
    "Annual Income: Rs. 1,20,000\n"
    "Aadhaar: 1234 5678 9012\n"
)


def make_client() -> AsyncClient:
    return AsyncClient(
        transport=ASGITransport(app=app),
        base_url="http://test",
        cookies=Cookies(),
    )


async def sign_in(client: AsyncClient, email: str = "citizen@example.com") -> None:
    response = await client.post(f"{API}/auth/dev-signin", json={"email": email})
    assert response.status_code == 200


async def allow(client: AsyncClient, purpose: str) -> None:
    response = await client.post(f"{API}/consent/grants", json={"purpose": purpose})
    assert response.status_code == 201


async def upload_income_document(client: AsyncClient) -> str:
    response = await client.post(
        f"{API}/vault/documents",
        files={"file": ("income.txt", INCOME_TEXT.encode(), "text/plain")},
    )
    assert response.status_code == 201
    assert response.json()["status"] == "processed"
    return response.json()["id"]


async def promote(client: AsyncClient, document_id: str):
    return await client.post(
        f"{API}/profile/values/promote", json={"document_id": document_id}
    )


async def seed_legacy_aadhaar(email: str = "citizen@example.com") -> str:
    async with async_session_factory() as session:
        user = (
            await session.execute(select(User).where(User.email == email))
        ).scalar_one()
        value = ProfileValue(
            user_id=user.id,
            field_key="aadhaar_number",
            value="123456789012",
            status=ProfileStatus.CONFIRMED,
        )
        session.add(value)
        await session.commit()
        return str(value.id)


async def seed_value(
    email: str = "citizen@example.com",
    field_key: str = "full_name",
    value: str = "Asha Devi",
) -> str:
    async with async_session_factory() as session:
        user = (
            await session.execute(select(User).where(User.email == email))
        ).scalar_one()
        record = ProfileValue(
            user_id=user.id,
            field_key=field_key,
            value=value,
            status=ProfileStatus.CONFIRMED,
        )
        session.add(record)
        await session.commit()
        return str(record.id)


async def withdraw(client: AsyncClient, purpose: str) -> None:
    grants = await client.get(f"{API}/consent/grants")
    assert grants.status_code == 200
    consent_id = next(
        grant["id"] for grant in grants.json() if grant["purpose"] == purpose
    )
    response = await client.post(f"{API}/consent/grants/{consent_id}/withdraw")
    assert response.status_code == 200


async def test_value_delete_routes_require_auth() -> None:
    async with make_client() as client:
        assert (
            await client.delete(f"{API}/profile/values")
        ).status_code == 401
        assert (
            await client.delete(f"{API}/profile/values/{uuid.uuid4()}")
        ).status_code == 401


async def test_delete_confirmed_value_works_after_consent_withdrawn() -> None:
    async with make_client() as client:
        await sign_in(client)
        await allow(client, "profile.storage")
        value_id = await seed_value()
        await withdraw(client, "profile.storage")

        response = await client.delete(f"{API}/profile/values/{value_id}")
        assert response.status_code == 204
        assert (
            await client.delete(f"{API}/profile/values/{value_id}")
        ).status_code == 204

    async with async_session_factory() as db:
        values = (
            await db.execute(
                select(ProfileValue).where(
                    ProfileValue.id == uuid.UUID(value_id)
                )
            )
        ).scalars().all()
        assert values == []
        audit = (
            await db.execute(
                select(AuditEvent).where(
                    AuditEvent.action == "profile.value_deleted"
                )
            )
        ).scalars().all()
        assert len(audit) == 1
        assert audit[0].resource_id == value_id
        assert audit[0].details == {"field_key": "full_name"}
        assert "Asha Devi" not in str(audit[0].details)


async def test_delete_value_removes_a_legacy_restricted_field() -> None:
    async with make_client() as client:
        await sign_in(client)
        value_id = await seed_legacy_aadhaar()

        assert (
            await client.delete(f"{API}/profile/values/{value_id}")
        ).status_code == 204

    async with async_session_factory() as db:
        value = (
            await db.execute(
                select(ProfileValue).where(
                    ProfileValue.id == uuid.UUID(value_id)
                )
            )
        ).scalar_one_or_none()
        assert value is None


async def test_delete_value_is_owner_scoped() -> None:
    async with make_client() as owner:
        await sign_in(owner)
        value_id = await seed_value()

        async with make_client() as other:
            await sign_in(other, email="other@example.com")
            assert (
                await other.delete(f"{API}/profile/values/{value_id}")
            ).status_code == 204

        async with async_session_factory() as db:
            value = (
                await db.execute(
                    select(ProfileValue).where(
                        ProfileValue.id == uuid.UUID(value_id)
                    )
                )
            ).scalar_one_or_none()
            assert value is not None

        assert (
            await owner.delete(f"{API}/profile/values/{value_id}")
        ).status_code == 204


async def test_delete_all_values_works_without_profile_consent() -> None:
    async with make_client() as client:
        await sign_in(client)
        await seed_value(field_key="full_name")
        await seed_value(field_key="address", value="14, Nehru Colony")

        assert (
            await client.delete(f"{API}/profile/values")
        ).status_code == 204
        assert (
            await client.delete(f"{API}/profile/values")
        ).status_code == 204

    async with async_session_factory() as db:
        assert (await db.execute(select(ProfileValue))).scalars().all() == []
        audit = (
            await db.execute(
                select(AuditEvent).where(
                    AuditEvent.action == "profile.values_deleted"
                )
            )
        ).scalars().all()
        assert len(audit) == 1
        assert audit[0].details == {"count": 2}


async def test_promote_requires_profile_consent() -> None:
    async with make_client() as client:
        await sign_in(client)
        await allow(client, "documents.processing")
        document_id = await upload_income_document(client)

        response = await promote(client, document_id)

        assert response.status_code == 403


async def test_promote_requires_document_consent() -> None:
    async with make_client() as client:
        await sign_in(client)
        await allow(client, "documents.processing")
        document_id = await upload_income_document(client)
        await allow(client, "profile.storage")
        await withdraw(client, "documents.processing")

        response = await promote(client, document_id)

        assert response.status_code == 403
        assert response.json()["detail"] == (
            "Active consent required for documents.processing"
        )


async def test_promote_creates_unconfirmed_source_linked_values() -> None:
    async with make_client() as client:
        await sign_in(client)
        await allow(client, "documents.processing")
        await allow(client, "profile.storage")
        document_id = await upload_income_document(client)

        response = await promote(client, document_id)

        assert response.status_code == 200
        values = response.json()
        assert len(values) == 6
        assert {v["field_key"] for v in values} == {
            "full_name",
            "father_name",
            "date_of_birth",
            "gender",
            "address",
            "annual_income",
        }
        assert {v["status"] for v in values} == {"unconfirmed"}
        full_name = next(v for v in values if v["field_key"] == "full_name")
        assert full_name["value"] == "Asha Devi"
        assert full_name["source_document_id"] == document_id
        assert full_name["source_locator"] == "line 1"
        assert full_name["confidence"] == "high"

        listed = await client.get(f"{API}/profile/values")
        assert [v["id"] for v in listed.json()] == [v["id"] for v in values]


async def test_legacy_aadhaar_is_hidden_from_profile_reads() -> None:
    async with make_client() as client:
        await sign_in(client)
        await allow(client, "documents.processing")
        await allow(client, "profile.storage")
        value_id = await seed_legacy_aadhaar()

        listed = (await client.get(f"{API}/profile/values")).json()
        assert "aadhaar_number" not in {v["field_key"] for v in listed}

        document_id = await upload_income_document(client)
        promoted = (await promote(client, document_id)).json()
        assert "aadhaar_number" not in {v["field_key"] for v in promoted}

        confirm = await client.post(f"{API}/profile/values/{value_id}/confirm")
        assert confirm.status_code == 404
        correct = await client.post(
            f"{API}/profile/values/{value_id}/correct",
            json={"value": "000000000000"},
        )
        assert correct.status_code == 404


async def test_correction_confirms_and_records_history() -> None:
    async with make_client() as client:
        await sign_in(client)
        await allow(client, "documents.processing")
        await allow(client, "profile.storage")
        document_id = await upload_income_document(client)
        values = (await promote(client, document_id)).json()
        full_name = next(v for v in values if v["field_key"] == "full_name")

        corrected = await client.post(
            f"{API}/profile/values/{full_name['id']}/correct",
            json={"value": "Asha Devi Sharma"},
        )

        assert corrected.status_code == 200
        body = corrected.json()
        assert body["value"] == "Asha Devi Sharma"
        assert body["status"] == "confirmed"
        # The value is now the citizen's own, so it keeps no source provenance
        # and carries no stale reason from before the correction.
        assert body["source_document_id"] is None
        assert body["source_locator"] is None
        assert body["confidence"] is None
        assert body["stale_reason"] is None
        assert body["correction_history"] == [
            {
                "old_value": "Asha Devi",
                "corrected_at": body["correction_history"][0]["corrected_at"],
            }
        ]


async def test_confirm_only_from_unconfirmed() -> None:
    async with make_client() as client:
        await sign_in(client)
        await allow(client, "documents.processing")
        await allow(client, "profile.storage")
        document_id = await upload_income_document(client)
        values = (await promote(client, document_id)).json()
        dob = next(v for v in values if v["field_key"] == "date_of_birth")

        confirmed = await client.post(f"{API}/profile/values/{dob['id']}/confirm")
        assert confirmed.status_code == 200
        assert confirmed.json()["status"] == "confirmed"

        again = await client.post(f"{API}/profile/values/{dob['id']}/confirm")
        assert again.status_code == 409


async def test_repromote_never_overwrites_confirmed_values() -> None:
    async with make_client() as client:
        await sign_in(client)
        await allow(client, "documents.processing")
        await allow(client, "profile.storage")
        document_id = await upload_income_document(client)
        values = (await promote(client, document_id)).json()
        full_name = next(v for v in values if v["field_key"] == "full_name")
        await client.post(
            f"{API}/profile/values/{full_name['id']}/correct",
            json={"value": "Asha Devi Sharma"},
        )

        repromoted = (await promote(client, document_id)).json()

        after = next(v for v in repromoted if v["field_key"] == "full_name")
        assert after["value"] == "Asha Devi Sharma"
        assert after["status"] == "confirmed"
        assert len(repromoted) == 6


async def test_reject_removes_unconfirmed_but_not_confirmed() -> None:
    async with make_client() as client:
        await sign_in(client)
        await allow(client, "documents.processing")
        await allow(client, "profile.storage")
        document_id = await upload_income_document(client)
        values = (await promote(client, document_id)).json()
        gender = next(v for v in values if v["field_key"] == "gender")
        full_name = next(v for v in values if v["field_key"] == "full_name")
        await client.post(f"{API}/profile/values/{full_name['id']}/confirm")

        rejected = await client.post(f"{API}/profile/values/{gender['id']}/reject")
        assert rejected.status_code == 204

        remaining = (await client.get(f"{API}/profile/values")).json()
        assert {v["field_key"] for v in remaining} == {
            "full_name",
            "father_name",
            "date_of_birth",
            "address",
            "annual_income",
        }

        blocked = await client.post(f"{API}/profile/values/{full_name['id']}/reject")
        assert blocked.status_code == 409


async def test_promote_requires_a_processed_document() -> None:
    async with make_client() as client:
        await sign_in(client)
        await allow(client, "documents.processing")
        await allow(client, "profile.storage")
        response = await client.post(
            f"{API}/vault/documents",
            files={"file": ("scan.png", b"\x89PNG\r\n\x1a\n" + b"\x00" * 32, "image/png")},
        )
        document_id = response.json()["id"]

        promoted = await promote(client, document_id)

        assert promoted.status_code == 409


async def test_profile_is_scoped_to_the_owner() -> None:
    async with make_client() as alice:
        await sign_in(alice, "alice@example.com")
        await allow(alice, "documents.processing")
        await allow(alice, "profile.storage")
        document_id = await upload_income_document(alice)
        values = (await promote(alice, document_id)).json()
        value_id = values[0]["id"]
        document_id_alice = document_id

        async with make_client() as bob:
            await sign_in(bob, "bob@example.com")
            await allow(bob, "documents.processing")
            await allow(bob, "profile.storage")

            assert (await bob.get(f"{API}/profile/values")).json() == []
            assert (
                await bob.post(f"{API}/profile/values/{value_id}/confirm")
            ).status_code == 404
            assert (await promote(bob, document_id_alice)).status_code == 404


async def test_promote_survives_a_lost_insert_race(monkeypatch) -> None:
    # Two promotes of one document can both see "no value yet" and then collide
    # on the unique (user_id, field_key). The loser must merge into the winner's
    # rows: no 500, and still exactly one row per field key.
    from app.modules.profile import service as profile_service

    async with make_client() as client:
        await sign_in(client)
        await allow(client, "documents.processing")
        await allow(client, "profile.storage")
        document_id = await upload_income_document(client)

        first = await promote(client, document_id)
        assert first.status_code == 200
        first_ids = {value["field_key"]: value["id"] for value in first.json()}

        original = profile_service.get_values_by_key
        calls = {"n": 0}

        async def miss_once(db, user_id):
            calls["n"] += 1
            if calls["n"] == 1:
                return {}
            return await original(db, user_id)

        monkeypatch.setattr(profile_service, "get_values_by_key", miss_once)

        second = await promote(client, document_id)

        assert second.status_code == 200
        assert {value["field_key"]: value["id"] for value in second.json()} == first_ids
        assert calls["n"] == 2

    async with async_session_factory() as session:
        rows = (await session.execute(select(ProfileValue))).scalars().all()
    keys = [(row.user_id, row.field_key) for row in rows]
    assert len(keys) == len(set(keys))


async def test_reject_works_without_active_consent() -> None:
    async with make_client() as client:
        await sign_in(client)
        await allow(client, "documents.processing")
        await allow(client, "profile.storage")
        document_id = await upload_income_document(client)
        values = (await promote(client, document_id)).json()

        grants = (await client.get(f"{API}/consent/grants")).json()
        active = next(
            g
            for g in grants
            if g["purpose"] == "profile.storage" and g["withdrawn_at"] is None
        )
        await client.post(f"{API}/consent/grants/{active['id']}/withdraw")

        response = await client.post(f"{API}/profile/values/{values[0]['id']}/reject")
        assert response.status_code == 204
