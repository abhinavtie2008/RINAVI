"""Seed one synthetic citizen's whole journey through the public API.

Used by the tests that must prove something about *every* kind of stored data
(account deletion, cross-account isolation). Every value is synthetic.
"""

from dataclasses import dataclass, field

from httpx import ASGITransport, AsyncClient, Cookies

from app.main import app

API = "/api/v1"
PURPOSES = (
    "documents.processing",
    "profile.storage",
    "applications.preparation",
    "locker.tracking",
)


def make_client() -> AsyncClient:
    return AsyncClient(
        transport=ASGITransport(app=app),
        base_url="http://test",
        cookies=Cookies(),
    )


@dataclass
class Journey:
    """What one account holds after `seed_journey`, plus the strings that must
    never be seen by anyone else."""

    email: str
    user_id: str
    income_document_id: str
    identity_document_id: str
    value_ids: list[str]
    draft_id: str
    case_id: str
    consent_id: str
    markers: list[str] = field(default_factory=list)


async def sign_in(client: AsyncClient, email: str) -> str:
    response = await client.post(f"{API}/auth/dev-signin", json={"email": email})
    assert response.status_code == 200
    return response.json()["id"]


async def allow_all(client: AsyncClient) -> str:
    consent_id = ""
    for purpose in PURPOSES:
        response = await client.post(f"{API}/consent/grants", json={"purpose": purpose})
        assert response.status_code == 201
        consent_id = response.json()["id"]
    return consent_id


async def _upload(client: AsyncClient, name: str, text: str) -> str:
    response = await client.post(
        f"{API}/vault/documents",
        files={"file": (name, text.encode(), "text/plain")},
    )
    assert response.status_code == 201
    assert response.json()["status"] == "processed"
    return response.json()["id"]


async def seed_journey(client: AsyncClient, tag: str) -> Journey:
    """Sign in as `<tag>@example.com` and leave a row in every user-owned table:
    consents, two documents with extracted fields, profile values, a completed
    draft, a tracked case with an event. `tag` makes every string unique."""
    email = f"{tag}@example.com"
    name = f"Specimen {tag}"
    address = f"{tag} Specimen Lane, Test Nagar"
    reference = f"REF-{tag.upper()}-0001"
    placeholder_number = "0000 0000 0000"
    income_text = (
        "SPECIMEN - SYNTHETIC DATA - NOT A REAL DOCUMENT\n"
        f"Applicant Name: {name}\n"
        f"Father's Name: Specimen Parent {tag}\n"
        "Date of Birth: 01/01/1990\n"
        "Gender: Female\n"
        f"Address: {address}\n"
        "Annual Income: Rs. 1,00,000\n"
    )
    identity_text = (
        "SPECIMEN - SYNTHETIC DATA - NOT A REAL DOCUMENT\n"
        f"Applicant Name: {name}\n"
        f"Address: {address}\n"
        f"Aadhaar: {placeholder_number}\n"
    )

    user_id = await sign_in(client, email)
    consent_id = await allow_all(client)
    income_id = await _upload(client, f"{tag}-income.txt", income_text)
    identity_id = await _upload(client, f"{tag}-identity.txt", identity_text)

    promoted = await client.post(f"{API}/profile/values/promote", json={"document_id": income_id})
    assert promoted.status_code == 200
    value_ids = [value["id"] for value in promoted.json()]
    assert value_ids
    for value_id in value_ids:
        confirmed = await client.post(f"{API}/profile/values/{value_id}/confirm")
        assert confirmed.status_code == 200

    created = await client.post(
        f"{API}/applications/drafts", json={"service_slug": "delhi-income-certificate"}
    )
    assert created.status_code == 201
    draft_id = created.json()["id"]
    purpose = await client.put(
        f"{API}/applications/drafts/{draft_id}/fields/purpose",
        json={"value": f"Purpose {tag}"},
    )
    assert purpose.status_code == 200
    for group_id, document_id in (
        ("income_evidence", income_id),
        ("identity_proof", identity_id),
        ("residence_proof", identity_id),
    ):
        linked = await client.put(
            f"{API}/applications/drafts/{draft_id}/documents/{document_id}",
            json={"group_id": group_id},
        )
        assert linked.status_code == 200
    declared = await client.put(
        f"{API}/applications/drafts/{draft_id}/declaration", json={"confirmed": True}
    )
    assert declared.status_code == 200
    assert declared.json()["validation"] == []

    completed = await client.post(f"{API}/applications/drafts/{draft_id}/complete")
    assert completed.status_code in (200, 201)
    case_id = completed.json()["id"]
    event = await client.post(
        f"{API}/locker/cases/{case_id}/events",
        json={"type": "submitted", "reference_number": reference},
    )
    assert event.status_code in (200, 201)

    return Journey(
        email=email,
        user_id=user_id,
        income_document_id=income_id,
        identity_document_id=identity_id,
        value_ids=value_ids,
        draft_id=draft_id,
        case_id=case_id,
        consent_id=consent_id,
        markers=[
            email,
            name,
            f"Specimen Parent {tag}",
            address,
            reference,
            f"Purpose {tag}",
            f"{tag}-income.txt",
            f"{tag}-identity.txt",
            placeholder_number,
        ],
    )
