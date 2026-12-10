"""Overlapping requests for the same row must not lose each other's change.

Each test sends two ordinary requests at once with asyncio.gather (no hooks, no
forced interleaving) and checks what a later read returns. They repeat a few rounds
because the failures these guard against were timing dependent: without the lock
most rounds lose a write, with it none do.
"""

import asyncio
import uuid
from typing import Any

from httpx import ASGITransport, AsyncClient, Cookies, Response
from sqlalchemy import func, select

from app.core.db import async_session_factory
from app.main import app
from app.modules.audit.models import AuditEvent

API = "/api/v1"
SLUG = "delhi-income-certificate"
ROUNDS = 6

NAME_TEXT = "Applicant Name: {name}\n"
INCOME_TEXT = "Applicant Name: Asha Devi\nAnnual Income: Rs. 1,20,000\n"
IDENTITY_TEXT = (
    "Applicant Name: Asha Devi\n"
    "Address: 14, Nehru Colony, Example Nagar\n"
    "Aadhaar: 1234 5678 9012\n"
)


def make_client() -> AsyncClient:
    return AsyncClient(
        transport=ASGITransport(app=app), base_url="http://test", cookies=Cookies()
    )


async def citizen(client: AsyncClient, *purposes: str) -> str:
    email = f"{uuid.uuid4().hex[:12]}@example.com"
    response = await client.post(f"{API}/auth/dev-signin", json={"email": email})
    assert response.status_code == 200
    for purpose in purposes:
        granted = await client.post(f"{API}/consent/grants", json={"purpose": purpose})
        assert granted.status_code == 201
    return response.json()["id"]


async def upload(client: AsyncClient, text: str, name: str = "doc.txt") -> str:
    response = await client.post(
        f"{API}/vault/documents", files={"file": (name, text.encode(), "text/plain")}
    )
    assert response.status_code == 201
    return response.json()["id"]


async def new_draft(client: AsyncClient) -> str:
    response = await client.post(f"{API}/applications/drafts", json={"service_slug": SLUG})
    assert response.status_code == 201
    return response.json()["id"]


async def audit_count(user_id: str, action: str) -> int:
    async with async_session_factory() as db:
        result = await db.execute(
            select(func.count())
            .select_from(AuditEvent)
            .where(AuditEvent.actor_user_id == uuid.UUID(user_id), AuditEvent.action == action)
        )
        return int(result.scalar_one())


def ok(*responses: Response) -> None:
    for response in responses:
        assert response.status_code == 200, response.text


# ----------------------------------------------------------------- drafts


async def test_two_field_saves_to_different_fields_both_persist() -> None:
    async with make_client() as client:
        await citizen(client, "applications.preparation")
        for round_number in range(ROUNDS):
            draft_id = await new_draft(client)
            base = f"{API}/applications/drafts/{draft_id}/fields"

            first, second = await asyncio.gather(
                client.put(f"{base}/applicant_name", json={"value": f"Name {round_number}"}),
                client.put(f"{base}/purpose", json={"value": f"Purpose {round_number}"}),
            )

            ok(first, second)
            values = (await client.get(f"{API}/applications/drafts/{draft_id}")).json()["values"]
            assert values["applicant_name"]["value"] == f"Name {round_number}"
            assert values["purpose"]["value"] == f"Purpose {round_number}"


async def test_two_evidence_attachments_to_different_groups_both_persist() -> None:
    async with make_client() as client:
        await citizen(client, "documents.processing", "applications.preparation")
        income = await upload(client, INCOME_TEXT, "income.txt")
        identity = await upload(client, IDENTITY_TEXT, "identity.txt")
        for _ in range(ROUNDS):
            draft_id = await new_draft(client)
            base = f"{API}/applications/drafts/{draft_id}/documents"

            first, second = await asyncio.gather(
                client.put(f"{base}/{income}", json={"group_id": "income_evidence"}),
                client.put(f"{base}/{identity}", json={"group_id": "identity_proof"}),
            )

            ok(first, second)
            links = (await client.get(f"{API}/applications/drafts/{draft_id}")).json()[
                "document_links"
            ]
            assert links.get("income_evidence") == [income]
            assert links.get("identity_proof") == [identity]


async def test_an_attachment_does_not_restore_a_link_removed_at_the_same_time() -> None:
    async with make_client() as client:
        await citizen(client, "documents.processing", "applications.preparation")
        income = await upload(client, INCOME_TEXT, "income.txt")
        identity = await upload(client, IDENTITY_TEXT, "identity.txt")
        for _ in range(ROUNDS):
            draft_id = await new_draft(client)
            base = f"{API}/applications/drafts/{draft_id}/documents"
            ok(await client.put(f"{base}/{income}", json={"group_id": "income_evidence"}))

            removed, added = await asyncio.gather(
                client.delete(f"{base}/{income}", params={"group_id": "income_evidence"}),
                client.put(f"{base}/{identity}", json={"group_id": "identity_proof"}),
            )

            ok(removed, added)
            links = (await client.get(f"{API}/applications/drafts/{draft_id}")).json()[
                "document_links"
            ]
            assert links.get("income_evidence", []) == []
            assert links.get("identity_proof") == [identity]


# ---------------------------------------------------------------- profile


async def _promoted_name(client: AsyncClient, name: str) -> dict[str, Any]:
    document = await upload(client, NAME_TEXT.format(name=name), f"{name}.txt")
    response = await client.post(
        f"{API}/profile/values/promote", json={"document_id": document}
    )
    ok(response)
    return next(v for v in response.json() if v["field_key"] == "full_name")


async def _full_name(client: AsyncClient) -> dict[str, Any]:
    values = (await client.get(f"{API}/profile/values")).json()
    return next(v for v in values if v["field_key"] == "full_name")


async def test_a_promotion_cannot_overwrite_a_correction_made_at_the_same_time() -> None:
    # A fresh citizen each round: once a value is confirmed a later promotion leaves it
    # alone, so only the first round of a shared account would exercise the race.
    # Dev sign-in is limited to 5 a minute, hence 4 rounds.
    for round_number in range(4):
        async with make_client() as client:
            await citizen(client, "documents.processing", "profile.storage")
            value = await _promoted_name(client, f"Alpha{round_number}")
            second = await upload(
                client, NAME_TEXT.format(name=f"Beta{round_number}"), "beta.txt"
            )
            correction = f"Citizen Correction {round_number}"

            promoted, corrected = await asyncio.gather(
                client.post(f"{API}/profile/values/promote", json={"document_id": second}),
                client.post(
                    f"{API}/profile/values/{value['id']}/correct", json={"value": correction}
                ),
            )

            ok(promoted, corrected)
            final = await _full_name(client)
            assert final["value"] == correction
            assert final["status"] == "confirmed"
            assert final["source_document_id"] is None


async def test_two_corrections_at_once_both_reach_the_history() -> None:
    for round_number in range(4):
        async with make_client() as client:
            await citizen(client, "documents.processing", "profile.storage")
            value = await _promoted_name(client, f"Gamma{round_number}")

            one, two = await asyncio.gather(
                client.post(
                    f"{API}/profile/values/{value['id']}/correct",
                    json={"value": f"First {round_number}"},
                ),
                client.post(
                    f"{API}/profile/values/{value['id']}/correct",
                    json={"value": f"Second {round_number}"},
                ),
            )

            ok(one, two)
            final = await _full_name(client)
            history = final["correction_history"]
            # The starting value and whichever correction went in first were both
            # overwritten, so both belong in the history; only the last stays current.
            assert len(history) == 2
            old_values = {entry["old_value"] for entry in history}
            assert f"Gamma{round_number}" in old_values
            assert final["value"] not in old_values


# ----------------------------------------------------------------- locker


async def _case(client: AsyncClient, user_id: str) -> str:
    from datetime import timedelta  # local: only this helper needs it

    from app.modules.identity.models import utcnow
    from app.modules.locker.models import ApplicationCase, CaseEvent

    async with async_session_factory() as db:
        case = ApplicationCase(
            user_id=uuid.UUID(user_id),
            service_slug=SLUG,
            service_name="Income Certificate (Delhi)",
            pack_version="1.0.0",
            packet_snapshot={"fields": [], "evidence": []},
            packet_text="RINAVI — application draft (NOT a submission)",
            created_at=utcnow() + timedelta(minutes=0),
        )
        db.add(case)
        await db.flush()
        db.add(CaseEvent(case_id=case.id, type="created", payload={}))
        await db.commit()
        return str(case.id)


async def test_concurrent_locker_events_never_move_progress_backwards() -> None:
    async with make_client() as client:
        user_id = await citizen(client, "locker.tracking")
        for _ in range(ROUNDS):
            case_id = await _case(client, user_id)
            base = f"{API}/locker/cases/{case_id}/events"

            outcome, submitted = await asyncio.gather(
                client.post(base, json={"type": "outcome_received", "outcome_notes": "Granted"}),
                client.post(base, json={"type": "submitted", "reference_number": "REF-1"}),
            )

            ok(outcome, submitted)
            case = (await client.get(f"{API}/locker/cases/{case_id}")).json()
            assert case["status"] == "outcome_received"
            assert {e["type"] for e in case["events"]} == {
                "created",
                "outcome_received",
                "submitted",
            }


# ---------------------------------------------------------------- consent


async def test_concurrent_withdrawals_keep_the_first_timestamp_and_one_audit() -> None:
    async with make_client() as client:
        user_id = await citizen(client)
        for purpose in ("documents.processing", "profile.storage", "locker.tracking"):
            granted = await client.post(f"{API}/consent/grants", json={"purpose": purpose})
            assert granted.status_code == 201
            grant_id = granted.json()["id"]

            first, second = await asyncio.gather(
                client.post(f"{API}/consent/grants/{grant_id}/withdraw"),
                client.post(f"{API}/consent/grants/{grant_id}/withdraw"),
            )

            ok(first, second)
            stored = next(
                g
                for g in (await client.get(f"{API}/consent/grants")).json()
                if g["id"] == grant_id
            )
            assert first.json()["withdrawn_at"] == second.json()["withdrawn_at"]
            assert stored["withdrawn_at"] == first.json()["withdrawn_at"]
        assert await audit_count(user_id, "consent.withdrawn") == 3


# --------------------------------------------------------------- identity


async def test_concurrent_logouts_record_one_sign_out() -> None:
    async with make_client() as client:
        user_id = await citizen(client)

        first, second = await asyncio.gather(
            client.post(f"{API}/auth/logout"), client.post(f"{API}/auth/logout")
        )

        assert first.status_code == 204
        assert second.status_code == 204
        assert await audit_count(user_id, "identity.signed_out") == 1


async def test_concurrent_account_deletions_do_not_fail() -> None:
    # Each round signs in once, and dev sign-in is limited to 5 a minute.
    for _ in range(4):
        async with make_client() as client:
            await citizen(client, "documents.processing")
            await upload(client, INCOME_TEXT)

            first, second = await asyncio.gather(
                client.delete(f"{API}/auth/account"), client.delete(f"{API}/auth/account")
            )

            # One request erases the account; the other either finds it already gone
            # (204) or no longer authenticates (401). Never a server error.
            assert {first.status_code, second.status_code} <= {204, 401}
            assert 204 in {first.status_code, second.status_code}
            assert (await client.get(f"{API}/auth/me")).status_code == 401

# --------------------------------------------------------------- erasure


async def test_a_field_save_next_to_a_draft_delete_never_errors() -> None:
    async with make_client() as client:
        await citizen(client, "applications.preparation")
        for round_number in range(ROUNDS):
            draft_id = await new_draft(client)
            base = f"{API}/applications/drafts/{draft_id}"

            saved, deleted = await asyncio.gather(
                client.put(
                    f"{base}/fields/applicant_name",
                    json={"value": f"Name {round_number}"},
                ),
                client.delete(base),
            )

            # The save either commits before the delete or finds the draft gone;
            # it must never fail writing into a row that no longer exists.
            assert deleted.status_code == 204
            assert saved.status_code in {200, 404}, saved.text
            assert (await client.get(base)).status_code == 404


async def test_a_field_save_next_to_erasing_every_draft_never_errors() -> None:
    async with make_client() as client:
        await citizen(client, "applications.preparation")
        for round_number in range(ROUNDS):
            draft_id = await new_draft(client)
            await new_draft(client)

            saved, erased = await asyncio.gather(
                client.put(
                    f"{API}/applications/drafts/{draft_id}/fields/applicant_name",
                    json={"value": f"Name {round_number}"},
                ),
                client.delete(f"{API}/applications/drafts"),
            )

            assert erased.status_code == 204
            assert saved.status_code in {200, 404}, saved.text
            assert (await client.get(f"{API}/applications/drafts")).json() == []


async def test_an_event_next_to_a_case_delete_never_errors() -> None:
    async with make_client() as client:
        user_id = await citizen(client, "locker.tracking")
        for _ in range(ROUNDS):
            case_id = await _case(client, user_id)
            base = f"{API}/locker/cases/{case_id}"

            recorded, deleted = await asyncio.gather(
                client.post(
                    f"{base}/events",
                    json={"type": "submitted", "reference_number": "REF-1"},
                ),
                client.delete(base),
            )

            assert deleted.status_code == 204
            assert recorded.status_code in {200, 404}, recorded.text
            assert (await client.get(base)).status_code == 404


async def test_an_event_next_to_erasing_every_case_never_errors() -> None:
    async with make_client() as client:
        user_id = await citizen(client, "locker.tracking")
        for _ in range(ROUNDS):
            case_id = await _case(client, user_id)

            recorded, erased = await asyncio.gather(
                client.post(
                    f"{API}/locker/cases/{case_id}/events",
                    json={"type": "submitted", "reference_number": "REF-1"},
                ),
                client.delete(f"{API}/locker/cases"),
            )

            assert erased.status_code == 204
            assert recorded.status_code in {200, 404}, recorded.text
            assert (await client.get(f"{API}/locker/cases")).json() == []
