"""Non-blocking advice for a draft, tied to an official source.

Validation (``validator.py``) says what is wrong with the data and stops the
draft from being finished. An advisory only says "worth a second look". It never
blocks a preview, a finish, an export or a packet, it is never stored, and it
does not decide whether anyone is eligible for anything.

Every rule here names the official page that supports it. A rule is added only
when an official Delhi Government page states it plainly; anything the sources
leave unclear, or say differently in different places, is recorded in
``docs/services/delhi-income-certificate-validation.md`` instead of being coded.
Rules are code, not pack data, so a new rule needs a reviewed change and the
contract test that checks each rule's source is one the service lists.
"""

import re
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

# The rule must run only for drafts of this service.
INCOME_CERTIFICATE = "delhi-income-certificate"

REVENUE_PAGE = "https://revenue.delhi.gov.in/revenue/income-certificate"


@dataclass(frozen=True)
class Source:
    title: str
    url: str
    checked_on: str


@dataclass(frozen=True)
class Rule:
    code: str
    service_slug: str
    source: Source
    check: Callable[[dict[str, Any], dict[str, Any], dict[str, str]], list[dict[str, Any]]]


def _same_name(left: str, right: str) -> bool:
    return re.sub(r"\s+", " ", left).strip().casefold() == re.sub(
        r"\s+", " ", right
    ).strip().casefold()


def _name_differs_from_profile(
    snapshot: dict[str, Any],
    values: dict[str, Any],
    profile_confirmed: dict[str, str],
) -> list[dict[str, Any]]:
    """The citizen kept a name that differs from the one on their profile.

    The Revenue Department page for this service says "The name of the
    applicant on the AADHAR card should match with Name of the Applicant". The
    profile name comes from the citizen's own identity documents, so a
    different name is worth checking against the ID they will submit. Spacing
    and letter case do not count as a difference. This says nothing about which
    name is right.
    """
    confirmed = profile_confirmed.get("full_name")
    if confirmed is None:
        return []
    found = []
    for field in snapshot["fields"]:
        if field["binding"] != "full_name":
            continue
        entry = values.get(field["id"])
        if (
            entry is not None
            and entry["origin"] == "citizen"
            and entry.get("overrides_profile")
            and entry["value"].strip() != ""
            and not _same_name(entry["value"], confirmed)
        ):
            found.append(
                {
                    "field_id": field["id"],
                    "message": (
                        f"This name differs from your confirmed profile name "
                        f'("{confirmed}"). The Revenue Department page says the '
                        "applicant's name should match the name on the Aadhaar "
                        "card, so check it against the identity document you "
                        "will use. You can still keep it."
                    ),
                }
            )
    return found


RULES: list[Rule] = [
    Rule(
        code="name_differs_from_profile",
        service_slug=INCOME_CERTIFICATE,
        source=Source(
            title="Revenue Department, GNCTD — Income Certificate",
            url=REVENUE_PAGE,
            checked_on="2026-12-16",
        ),
        check=_name_differs_from_profile,
    ),
]


def draft_advisories(
    service_slug: str,
    snapshot: dict[str, Any],
    values: dict[str, Any],
    profile_confirmed: dict[str, str],
) -> list[dict[str, Any]]:
    advisories: list[dict[str, Any]] = []
    for rule in RULES:
        if rule.service_slug != service_slug:
            continue
        for found in rule.check(snapshot, values, profile_confirmed):
            advisories.append(
                {
                    "code": rule.code,
                    "field_id": found["field_id"],
                    "message": found["message"],
                    "source_title": rule.source.title,
                    "source_url": rule.source.url,
                    "checked_on": rule.source.checked_on,
                }
            )
    return advisories
