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


async def test_citizen_can_override_a_profile_value_in_a_draft() -> None:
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
        url = f"{API}/applications/drafts/{draft['id']}"

        # Typing a different value is still refused as unlinked ...
        plain = await client.put(
            f"{url}/fields/applicant_name", json={"value": "Asha D. Sharma"}
        )
        assert plain.status_code == 200
        assert plain.json()["values"]["applicant_name"].get("overrides_profile") is False
        assert any(
            i["code"] == "value_not_source_linked" and i["field_id"] == "applicant_name"
            for i in plain.json()["validation"]
        )

        # ... until the citizen says it is deliberate.
        chosen = await client.put(
            f"{url}/fields/applicant_name",
            json={"value": "Asha D. Sharma", "override_profile": True},
        )
        assert chosen.status_code == 200
        entry = chosen.json()["values"]["applicant_name"]
        assert entry == {
            "value": "Asha D. Sharma",
            "origin": "citizen",
            "overrides_profile": True,
        }
        assert not any(
            i["field_id"] == "applicant_name" for i in chosen.json()["validation"]
        )

        # Refresh from profile leaves the citizen's own value alone.
        refreshed = await client.post(f"{url}/refresh")
        assert refreshed.json()["values"]["applicant_name"]["value"] == "Asha D. Sharma"

        # Clearing it and refreshing takes the profile value again.
        await client.put(f"{url}/fields/applicant_name", json={"value": ""})
        again = await client.post(f"{url}/refresh")
        assert again.json()["values"]["applicant_name"] == {
            "value": "Asha Devi",
            "origin": "profile",
            "overrides_profile": False,
        }


async def test_advisories_are_shown_but_never_block_finishing() -> None:
    async with make_client() as client:
        await sign_in(client, "advisory@example.com")
        await allow(client, "documents.processing")
        await allow(client, "profile.storage")
        await allow(client, "applications.preparation")
        await allow(client, "locker.tracking")
        income_id = await upload(client, INCOME_TEXT, "income.txt")
        identity_id = await upload(client, IDENTITY_TEXT, "identity.txt")
        await promote_and_confirm(client, income_id)
        draft = (
            await client.post(
                f"{API}/applications/drafts",
                json={"service_slug": "delhi-income-certificate"},
            )
        ).json()
        url = f"{API}/applications/drafts/{draft['id']}"
        assert draft["advisories"] == []

        chosen = await client.put(
            f"{url}/fields/applicant_name",
            json={"value": "Asha D. Sharma", "override_profile": True},
        )
        body = chosen.json()
        assert [a["code"] for a in body["advisories"]] == ["name_differs_from_profile"]
        assert body["advisories"][0]["source_url"].startswith("https://revenue.delhi.gov.in/")
        # An advisory is not a validation issue.
        assert not any(i["code"] == "name_differs_from_profile" for i in body["validation"])

        # The list endpoint carries them too.
        listed = (await client.get(f"{API}/applications/drafts")).json()
        assert listed[0]["advisories"] == body["advisories"]

        # The rest of the draft, so that only the advisory is left.
        await client.put(f"{url}/fields/purpose", json={"value": "Scholarship"})
        for group in ("identity_proof", "residence_proof"):
            await client.put(
                f"{url}/documents/{identity_id}", json={"group_id": group}
            )
        await client.put(
            f"{url}/documents/{income_id}", json={"group_id": "income_evidence"}
        )
        await client.put(f"{url}/declaration", json={"confirmed": True})
        ready = (await client.get(url)).json()
        assert ready["validation"] == []
        assert ready["advisories"] != []
        assert (await client.get(f"{url}/export")).status_code == 200
        completed = await client.post(f"{url}/complete")
        assert completed.status_code in (200, 201)
