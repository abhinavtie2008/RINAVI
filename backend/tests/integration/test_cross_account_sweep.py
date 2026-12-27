"""One account cannot see, change or learn about another account's data.

The per-module tests each check a few foreign ids. This sweep covers every
endpoint that takes an id of something an account owns, with every HTTP verb
the API offers on it, and holds each one to the same standard:

* a foreign id is answered exactly like an id that does not exist (same status,
  same body once the id itself is masked), so a response cannot be used to find
  out whether someone else's record exists;
* no string from the owner's journey appears in any response or log line;
* the owner's data is byte-for-byte what it was before the attempts.

A guard fails the run when a new id-bearing endpoint is added without an entry
here, so a route cannot skip the check by being new.
"""

import json
import logging
import uuid

import pytest

from app.main import app
from tests.journeys import API, Journey, allow_all, make_client, seed_journey, sign_in

# method, path template, JSON body. Placeholders name the owner's real ids.
SWEEP: list[tuple[str, str, dict | None]] = [
    ("GET", "/applications/drafts/{draft_id}", None),
    ("DELETE", "/applications/drafts/{draft_id}", None),
    ("POST", "/applications/drafts/{draft_id}/complete", None),
    ("PUT", "/applications/drafts/{draft_id}/declaration", {"confirmed": True}),
    (
        "PUT",
        "/applications/drafts/{draft_id}/documents/{document_id}",
        {"group_id": "income_evidence"},
    ),
    ("DELETE", "/applications/drafts/{draft_id}/documents/{document_id}", None),
    ("GET", "/applications/drafts/{draft_id}/export", None),
    ("PUT", "/applications/drafts/{draft_id}/fields/{field_id}", {"value": "x"}),
    ("POST", "/applications/drafts/{draft_id}/refresh", None),
    ("POST", "/consent/grants/{consent_id}/withdraw", None),
    ("GET", "/locker/cases/{case_id}", None),
    ("DELETE", "/locker/cases/{case_id}", None),
    ("POST", "/locker/cases/{case_id}/apply-again", None),
    (
        "POST",
        "/locker/cases/{case_id}/events",
        {"type": "submitted", "reference_number": "ATTEMPT-1"},
    ),
    ("DELETE", "/profile/values/{value_id}", None),
    ("POST", "/profile/values/{value_id}/confirm", None),
    ("POST", "/profile/values/{value_id}/correct", {"value": "x"}),
    ("POST", "/profile/values/{value_id}/reject", None),
    ("DELETE", "/vault/documents/{document_id}", None),
    ("GET", "/vault/documents/{document_id}", None),
    ("GET", "/vault/documents/{document_id}/content", None),
    ("GET", "/vault/documents/{document_id}/fields", None),
    ("POST", "/vault/documents/{document_id}/retry", None),
]
# Public reference data, not owned by anyone.
PUBLIC_ID_ROUTES = {("GET", f"{API}/catalog/services/{{slug}}")}
# The id travels in the body; exercised by the explicit tests below.
BODY_ID_ROUTES = {("POST", f"{API}/profile/values/promote")}


def owner_ids(journey: Journey) -> dict[str, str]:
    return {
        "draft_id": journey.draft_id,
        "document_id": journey.income_document_id,
        "case_id": journey.case_id,
        "value_id": journey.value_ids[0],
        "consent_id": journey.consent_id,
        "field_id": "purpose",
    }


def stranger_ids(journey: Journey) -> dict[str, str]:
    """Same shape, ids that exist nowhere."""
    ids = {key: str(uuid.uuid4()) for key in owner_ids(journey)}
    ids["field_id"] = "purpose"
    return ids


def mask(text: str, *id_sets: dict[str, str]) -> str:
    for ids in id_sets:
        for key, value in ids.items():
            if key != "field_id":
                text = text.replace(value, "<ID>")
    return text


async def snapshot(client, journey: Journey) -> str:
    """Everything the owner can read about their own account, as one string."""
    parts = []
    for path in (
        "/vault/documents",
        "/profile/values",
        "/applications/drafts",
        "/locker/cases",
        "/consent/grants",
        f"/applications/drafts/{journey.draft_id}",
        f"/locker/cases/{journey.case_id}",
        f"/vault/documents/{journey.income_document_id}/fields",
        f"/vault/documents/{journey.income_document_id}/content",
        f"/vault/documents/{journey.identity_document_id}/content",
    ):
        response = await client.get(f"{API}{path}")
        assert response.status_code == 200, path
        parts.append(response.text)
    return "\n".join(parts)


async def call(client, method: str, template: str, body, ids: dict[str, str]):
    path = template.format(**ids)
    return await client.request(method, f"{API}{path}", json=body)


def test_the_sweep_covers_every_endpoint_that_takes_an_id() -> None:
    covered = {(method, f"{API}{template}") for method, template, _ in SWEEP}
    declared = set()
    for path, operations in app.openapi()["paths"].items():
        if "{" not in path:
            continue
        for method in operations:
            declared.add((method.upper(), path))
    declared -= PUBLIC_ID_ROUTES
    assert declared == covered, (
        "an endpoint that takes an id is missing from SWEEP (or SWEEP lists one "
        f"that no longer exists): {sorted(declared ^ covered)}"
    )


async def test_foreign_ids_behave_like_missing_ids_and_leak_nothing(caplog) -> None:
    async with make_client() as owner, make_client() as other:
        journey = await seed_journey(owner, "owner")
        await sign_in(other, "stranger@example.com")
        await allow_all(other)  # consent is not what stops them
        before = await snapshot(owner, journey)
        real, fake = owner_ids(journey), stranger_ids(journey)

        mismatches: list[str] = []
        leaks: list[str] = []
        with caplog.at_level(logging.DEBUG):
            for method, template, body in SWEEP:
                foreign = await call(other, method, template, body, real)
                missing = await call(other, method, template, body, fake)
                label = f"{method} {template}"
                if foreign.status_code != missing.status_code:
                    mismatches.append(f"{label}: {foreign.status_code} vs {missing.status_code}")
                elif mask(foreign.text, real) != mask(missing.text, fake):
                    mismatches.append(f"{label}: bodies differ")
                # The id the stranger typed is theirs to see echoed; nothing else is.
                shown = mask(foreign.text, real)
                leaks += [f"{label}: {s}" for s in journey.markers if s in shown]
                assert foreign.status_code in (204, 404), label

        log_text = caplog.text
        assert mismatches == []
        assert leaks == []
        # Log lines carry no marker (ids are masked: the id of a rejected request
        # is not a secret to the person who sent it).
        masked_log = mask(log_text, real)
        assert [s for s in journey.markers if s in masked_log] == []
        assert journey.user_id not in log_text
        # Nothing the stranger did changed what the owner holds.
        assert await snapshot(owner, journey) == before


async def test_a_stranger_cannot_build_on_someone_elses_document() -> None:
    async with make_client() as owner, make_client() as other:
        journey = await seed_journey(owner, "docowner")
        await sign_in(other, "builder@example.com")
        await allow_all(other)
        draft = await other.post(
            f"{API}/applications/drafts", json={"service_slug": "delhi-income-certificate"}
        )
        assert draft.status_code == 201
        draft_id = draft.json()["id"]

        for document_id, label in (
            (journey.income_document_id, "foreign"),
            (str(uuid.uuid4()), "missing"),
        ):
            linked = await other.put(
                f"{API}/applications/drafts/{draft_id}/documents/{document_id}",
                json={"group_id": "income_evidence"},
            )
            promoted = await other.post(
                f"{API}/profile/values/promote", json={"document_id": document_id}
            )
            outcome = (
                linked.status_code,
                mask(linked.text, {"d": document_id}),
                promoted.status_code,
                mask(promoted.text, {"d": document_id}),
            )
            if label == "foreign":
                foreign_outcome = outcome
            else:
                assert outcome == foreign_outcome, "a foreign document must look like a missing one"
            assert not [s for s in journey.markers if s in json.dumps(outcome)]

        # The stranger's draft ended up with nothing from the owner.
        mine = await other.get(f"{API}/applications/drafts/{draft_id}")
        assert journey.income_document_id not in mine.text
        assert (await other.get(f"{API}/profile/values")).json() == []


@pytest.mark.parametrize(
    "path", ["/vault/documents", "/profile/values", "/applications/drafts", "/locker/cases"]
)
async def test_list_and_export_views_hold_only_the_callers_data(path: str) -> None:
    async with make_client() as owner, make_client() as other:
        journey = await seed_journey(owner, "listowner")
        await sign_in(other, "lister@example.com")
        await allow_all(other)

        response = await other.get(f"{API}{path}")
        assert response.status_code == 200
        assert response.json() == []

        export = await other.get(f"{API}/auth/export")
        assert export.status_code == 200
        for marker in journey.markers:
            assert marker not in export.text
        assert journey.user_id not in export.text
