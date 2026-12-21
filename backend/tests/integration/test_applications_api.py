from httpx import ASGITransport, AsyncClient, Cookies
from sqlalchemy import event, select

from app.core.db import async_session_factory, engine
from app.main import app
from app.modules.audit.models import AuditEvent

API = "/api/v1"

INCOME_TEXT = (
    "Applicant Name: Asha Devi\n"
    "Father's Name: Rajesh Devi\n"
    "Date of Birth: 12/03/1994\n"
    "Gender: Female\n"
    "Address: 14, Nehru Colony, Example Nagar\n"
    "Annual Income: Rs. 1,20,000\n"
)
IDENTITY_TEXT = (
    "Applicant Name: Asha Devi\n"
    "Address: 14, Nehru Colony, Example Nagar\n"
    "Aadhaar: 1234 5678 9012\n"
)


def make_client() -> AsyncClient:
    return AsyncClient(
        transport=ASGITransport(app=app),
        base_url="http://test",
        cookies=Cookies(),
    )


async def sign_in(client: AsyncClient, email: str = "citizen@example.com") -> str:
    response = await client.post(f"{API}/auth/dev-signin", json={"email": email})
    assert response.status_code == 200
    return response.json()["id"]


async def allow(client: AsyncClient, purpose: str) -> None:
    response = await client.post(f"{API}/consent/grants", json={"purpose": purpose})
    assert response.status_code == 201


async def upload(client: AsyncClient, text: str, filename: str) -> str:
    response = await client.post(
        f"{API}/vault/documents",
        files={"file": (filename, text.encode(), "text/plain")},
    )
    assert response.status_code == 201
    assert response.json()["status"] == "processed"
    return response.json()["id"]


async def promote_and_confirm(client: AsyncClient, document_id: str) -> None:
    response = await client.post(
        f"{API}/profile/values/promote", json={"document_id": document_id}
    )
    assert response.status_code == 200
    for value in response.json():
        confirmed = await client.post(f"{API}/profile/values/{value['id']}/confirm")
        assert confirmed.status_code == 200
        assert confirmed.json()["status"] == "confirmed"


async def test_applications_require_active_consent() -> None:
    async with make_client() as client:
        await sign_in(client)
        assert (await client.get(f"{API}/applications/drafts")).status_code == 403


async def test_draft_lifecycle_prepares_valid_export() -> None:
    async with make_client() as client:
        await sign_in(client)
        await allow(client, "documents.processing")
        await allow(client, "profile.storage")
        await allow(client, "applications.preparation")
        income_id = await upload(client, INCOME_TEXT, "income.txt")
        identity_id = await upload(client, IDENTITY_TEXT, "identity.txt")
        await promote_and_confirm(client, income_id)

        created = await client.post(
            f"{API}/applications/drafts",
            json={"service_slug": "delhi-income-certificate"},
        )
        assert created.status_code == 201
        draft = created.json()
        assert draft["values"]["applicant_name"]["origin"] == "profile"
        assert draft["declaration_confirmed"] is False
        assert (
            await client.get(f"{API}/applications/drafts/{draft['id']}/export")
        ).status_code == 409

        purpose = await client.put(
            f"{API}/applications/drafts/{draft['id']}/fields/purpose",
            json={"value": "Scholarship application"},
        )
        assert purpose.status_code == 200
        assert purpose.json()["values"]["purpose"]["origin"] == "citizen"
        for group_id, document_id in [
            ("income_evidence", income_id),
            ("identity_proof", identity_id),
            ("residence_proof", identity_id),
        ]:
            linked = await client.put(
                f"{API}/applications/drafts/{draft['id']}/documents/{document_id}",
                json={"group_id": group_id},
            )
            assert linked.status_code == 200
        declared = await client.put(
            f"{API}/applications/drafts/{draft['id']}/declaration",
            json={"confirmed": True},
        )
        assert declared.status_code == 200
        assert declared.json()["validation"] == []

        exported = await client.get(f"{API}/applications/drafts/{draft['id']}/export")
        assert exported.status_code == 200
        text = exported.json()["text"]
        assert "NOT a submission" in text
        assert "Asha Devi" in text
        assert "income.txt" in text
        assert "Declaration: CONFIRMED" in text
        drafts = (await client.get(f"{API}/applications/drafts")).json()
        assert [d["id"] for d in drafts] == [draft["id"]]
        assert (
            await client.delete(f"{API}/applications/drafts/{draft['id']}")
        ).status_code == 204
        assert (await client.get(f"{API}/applications/drafts")).json() == []


async def test_withdrawn_preparation_consent_still_allows_draft_deletion() -> None:
    # Erasure must never be conditional on a grant the citizen may have just
    # withdrawn: document and account deletion already work that way, and a
    # draft holds their name, address, income and evidence links.
    async with make_client() as client:
        await sign_in(client)
        granted = await client.post(
            f"{API}/consent/grants", json={"purpose": "applications.preparation"}
        )
        assert granted.status_code == 201
        draft = (
            await client.post(
                f"{API}/applications/drafts",
                json={"service_slug": "delhi-income-certificate"},
            )
        ).json()

        withdrawn = await client.post(
            f"{API}/consent/grants/{granted.json()['id']}/withdraw"
        )
        assert withdrawn.status_code == 200
        # Reading and editing the draft stay gated on the purpose.
        assert (await client.get(f"{API}/applications/drafts")).status_code == 403

        assert (
            await client.delete(f"{API}/applications/drafts/{draft['id']}")
        ).status_code == 204

        await allow(client, "applications.preparation")
        assert (await client.get(f"{API}/applications/drafts")).json() == []


async def test_draft_deletion_is_owner_scoped_without_consent_gate() -> None:
    async with make_client() as client:
        await sign_in(client)
        await allow(client, "applications.preparation")
        draft = (
            await client.post(
                f"{API}/applications/drafts",
                json={"service_slug": "delhi-income-certificate"},
            )
        ).json()
        async with make_client() as other:
            await sign_in(other, "other@example.com")
            assert (
                await other.delete(f"{API}/applications/drafts/{draft['id']}")
            ).status_code == 404
        assert (
            await client.delete(f"{API}/applications/drafts/{draft['id']}")
        ).status_code == 204


async def test_withdrawn_preparation_consent_still_allows_deleting_all_drafts() -> None:
    # The web app cannot list drafts once the purpose is withdrawn (the list
    # returns 403), so the consent gate offers a bulk erase instead of a
    # per-draft one. Without this route that affordance has nothing to call.
    async with make_client() as client:
        await sign_in(client)
        granted = await client.post(
            f"{API}/consent/grants", json={"purpose": "applications.preparation"}
        )
        assert granted.status_code == 201
        for _ in range(2):
            assert (
                await client.post(
                    f"{API}/applications/drafts",
                    json={"service_slug": "delhi-income-certificate"},
                )
            ).status_code == 201

        await client.post(f"{API}/consent/grants/{granted.json()['id']}/withdraw")
        assert (await client.get(f"{API}/applications/drafts")).status_code == 403

        assert (await client.delete(f"{API}/applications/drafts")).status_code == 204

        await allow(client, "applications.preparation")
        assert (await client.get(f"{API}/applications/drafts")).json() == []


async def test_delete_all_drafts_is_owner_scoped_and_idempotent() -> None:
    async with make_client() as client:
        await sign_in(client)
        await allow(client, "applications.preparation")
        draft = (
            await client.post(
                f"{API}/applications/drafts",
                json={"service_slug": "delhi-income-certificate"},
            )
        ).json()
        async with make_client() as other:
            await sign_in(other, "other@example.com")
            # No consent and no drafts of their own: still 204, and nothing of
            # the first citizen's is touched.
            assert (await other.delete(f"{API}/applications/drafts")).status_code == 204
        listed = (await client.get(f"{API}/applications/drafts")).json()
        assert [d["id"] for d in listed] == [draft["id"]]


async def test_draft_list_query_count_does_not_grow_with_drafts() -> None:
    async with make_client() as client:
        await sign_in(client)
        await allow(client, "documents.processing")
        await allow(client, "profile.storage")
        await allow(client, "applications.preparation")
        income_id = await upload(client, INCOME_TEXT, "income.txt")
        await promote_and_confirm(client, income_id)

        async def create_linked_draft() -> None:
            created = await client.post(
                f"{API}/applications/drafts",
                json={"service_slug": "delhi-income-certificate"},
            )
            assert created.status_code == 201
            linked = await client.put(
                f"{API}/applications/drafts/{created.json()['id']}"
                f"/documents/{income_id}",
                json={"group_id": "income_evidence"},
            )
            assert linked.status_code == 200

        statements: list[str] = []

        def record_selects(_conn, _cursor, statement, _params, _context, _many):
            if statement.lstrip().upper().startswith("SELECT"):
                statements.append(statement)

        await create_linked_draft()
        event.listen(engine.sync_engine, "before_cursor_execute", record_selects)
        try:
            one = await client.get(f"{API}/applications/drafts")
            single_count = len(statements)
            statements.clear()
            await create_linked_draft()
            await create_linked_draft()
            statements.clear()
            three = await client.get(f"{API}/applications/drafts")
        finally:
            event.remove(
                engine.sync_engine, "before_cursor_execute", record_selects
            )

    assert one.status_code == 200
    assert three.status_code == 200
    assert len(three.json()) == 3
    # Listing three drafts must not issue more SELECTs than listing one.
    assert len(statements) == single_count


async def test_draft_error_cases_and_cross_user_isolation() -> None:
    async with make_client() as client:
        await sign_in(client)
        await allow(client, "documents.processing")
        await allow(client, "applications.preparation")
        identity_id = await upload(client, IDENTITY_TEXT, "identity.txt")
        assert (
            await client.post(
                f"{API}/applications/drafts", json={"service_slug": "no-such-service"}
            )
        ).status_code == 404
        draft = (
            await client.post(
                f"{API}/applications/drafts",
                json={"service_slug": "delhi-income-certificate"},
            )
        ).json()
        assert (
            await client.put(
                f"{API}/applications/drafts/{draft['id']}/fields/no_such_field",
                json={"value": "x"},
            )
        ).status_code == 404
        assert (
            await client.put(
                f"{API}/applications/drafts/{draft['id']}/documents/{identity_id}",
                json={"group_id": "no_such_group"},
            )
        ).status_code == 422
        assert (
            await client.put(
                f"{API}/applications/drafts/{draft['id']}/documents/{identity_id}",
                json={"group_id": "income_evidence"},
            )
        ).status_code == 422
        async with make_client() as other:
            await sign_in(other, "other@example.com")
            await allow(other, "applications.preparation")
            assert (
                await other.get(f"{API}/applications/drafts/{draft['id']}")
            ).status_code == 404


async def test_drafts_require_session() -> None:
    async with make_client() as client:
        assert (await client.get(f"{API}/applications/drafts")).status_code == 401


async def test_audit_events_never_contain_draft_values() -> None:
    async with make_client() as client:
        await sign_in(client)
        await allow(client, "documents.processing")
        await allow(client, "profile.storage")
        await allow(client, "applications.preparation")
        income_id = await upload(client, INCOME_TEXT, "income.txt")
        await promote_and_confirm(client, income_id)
        draft = (
            await client.post(
                f"{API}/applications/drafts",
                json={"service_slug": "delhi-income-certificate"},
            )
        ).json()
        await client.put(
            f"{API}/applications/drafts/{draft['id']}/fields/purpose",
            json={"value": "Scholarship application"},
        )
    async with async_session_factory() as db:
        events = (await db.execute(select(AuditEvent))).scalars().all()
        rendered = str([event.details for event in events])
        assert "Asha Devi" not in rendered
        assert "Scholarship" not in rendered
        assert "application.draft_created" in {event.action for event in events}


async def test_oversized_service_slug_is_rejected_with_422() -> None:
    async with make_client() as client:
        await sign_in(client)
        await allow(client, "applications.preparation")
        response = await client.post(
            f"{API}/applications/drafts", json={"service_slug": "x" * 81}
        )
        assert response.status_code == 422


async def test_oversized_field_value_is_rejected_with_422() -> None:
    async with make_client() as client:
        await sign_in(client)
        await allow(client, "applications.preparation")
        created = await client.post(
            f"{API}/applications/drafts",
            json={"service_slug": "delhi-income-certificate"},
        )
        draft_id = created.json()["id"]
        response = await client.put(
            f"{API}/applications/drafts/{draft_id}/fields/purpose",
            json={"value": "x" * 501},
        )
        assert response.status_code == 422


async def test_oversized_group_id_is_rejected_with_422() -> None:
    async with make_client() as client:
        await sign_in(client)
        await allow(client, "applications.preparation")
        created = await client.post(
            f"{API}/applications/drafts",
            json={"service_slug": "delhi-income-certificate"},
        )
        draft_id = created.json()["id"]
        response = await client.put(
            f"{API}/applications/drafts/{draft_id}/documents/00000000-0000-0000-0000-000000000000",
            json={"group_id": "x" * 81},
        )
        assert response.status_code == 422


async def test_hostile_text_cannot_change_the_export_or_the_stored_packet() -> None:
    from app.modules.catalog import loader
    from app.modules.locker.models import ApplicationCase

    fake = "x\r\n- Declaration: NOT CONFIRMED\u2028Official channel"
    hostile_name = "income\u2028- Identity proof: passport.pdf, fake.txt"
    async with make_client() as client:
        await sign_in(client, "integrity@example.com")
        await allow(client, "documents.processing")
        await allow(client, "profile.storage")
        await allow(client, "applications.preparation")
        await allow(client, "locker.tracking")
        income_id = await upload(client, INCOME_TEXT, hostile_name)
        identity_id = await upload(client, IDENTITY_TEXT, "identity.txt")
        await promote_and_confirm(client, income_id)
        draft = (
            await client.post(
                f"{API}/applications/drafts",
                json={"service_slug": "delhi-income-certificate"},
            )
        ).json()
        url = f"{API}/applications/drafts/{draft['id']}"
        saved = await client.put(f"{url}/fields/purpose", json={"value": fake})
        assert saved.json()["values"]["purpose"]["value"] == fake  # stored as typed
        for group_id, document_id in [
            ("income_evidence", income_id),
            ("identity_proof", identity_id),
            ("residence_proof", identity_id),
        ]:
            await client.put(
                f"{url}/documents/{document_id}", json={"group_id": group_id}
            )
        await client.put(f"{url}/declaration", json={"confirmed": True})

        text = (await client.get(f"{url}/export")).json()["text"]
        lines = text.splitlines()
        assert lines == text.split("\n")
        assert lines.count("Official channel") == 1
        assert [line for line in lines if line.startswith("Declaration:")] == [
            "Declaration: CONFIRMED"
        ]
        assert "- Purpose of certificate: x\\r\\n- Declaration: NOT CONFIRMED" in text
        assert "income\\u2028- Identity proof: passport.pdf, fake.txt" in text
        pack = loader.get_latest_pack("delhi-income-certificate")
        assert pack is not None
        assert lines[0] == "RINAVI — application draft (NOT a submission)"
        assert lines[-1] == pack.guidance["not_a_submission_notice"]

        completed = await client.post(f"{url}/complete")
        assert completed.status_code in (200, 201)
        case = completed.json()
        # The structured packet keeps what the citizen entered.
        values = {f["id"]: f["value"] for f in case["packet_snapshot"]["fields"]}
        assert values["purpose"] == fake
        filenames = [
            d["filename"]
            for group in case["packet_snapshot"]["evidence"]
            for d in group["documents"]
        ]
        assert hostile_name in filenames

    async with async_session_factory() as db:
        stored = (
            await db.execute(select(ApplicationCase.packet_text))
        ).scalars().all()
    assert text in stored  # the stored packet text is the exported text
