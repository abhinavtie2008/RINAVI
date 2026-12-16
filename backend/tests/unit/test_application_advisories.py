from typing import Any

from app.modules.applications.advisories import RULES, draft_advisories
from app.modules.applications.service import _snapshot
from app.modules.catalog.loader import get_latest_pack, get_service

SLUG = "delhi-income-certificate"
PACK = get_latest_pack(SLUG)
assert PACK is not None
SNAPSHOT = _snapshot(PACK)
PROFILE = {"full_name": "Asha Devi"}


def _name(
    value: str, *, override: bool = True, origin: str = "citizen"
) -> dict[str, dict[str, Any]]:
    entry: dict[str, Any] = {"value": value, "origin": origin}
    if override:
        entry["overrides_profile"] = True
    return {"applicant_name": entry}


def test_a_kept_name_that_differs_from_the_profile_gets_a_sourced_advisory() -> None:
    found = draft_advisories(SLUG, SNAPSHOT, _name("Asha D. Sharma"), PROFILE)
    assert [a["code"] for a in found] == ["name_differs_from_profile"]
    advisory = found[0]
    assert advisory["field_id"] == "applicant_name"
    assert '"Asha Devi"' in advisory["message"]
    assert "You can still keep it" in advisory["message"]
    assert advisory["source_url"] == (
        "https://revenue.delhi.gov.in/revenue/income-certificate"
    )
    assert advisory["checked_on"] == "2026-12-16"


def test_spacing_and_letter_case_are_not_a_difference() -> None:
    assert draft_advisories(SLUG, SNAPSHOT, _name("  asha   DEVI "), PROFILE) == []


def test_nothing_is_said_without_a_deliberate_override_or_a_profile_name() -> None:
    # Typed without the override: the blocking source-link check owns this case.
    assert (
        draft_advisories(SLUG, SNAPSHOT, _name("Asha Sharma", override=False), PROFILE)
        == []
    )
    # Filled from the profile.
    assert (
        draft_advisories(
            SLUG, SNAPSHOT, _name("Asha Devi", override=False, origin="profile"), PROFILE
        )
        == []
    )
    # Nothing confirmed to compare with.
    assert draft_advisories(SLUG, SNAPSHOT, _name("Asha Sharma"), {}) == []
    assert draft_advisories(SLUG, SNAPSHOT, {}, PROFILE) == []


def test_rules_run_only_for_their_own_service() -> None:
    assert draft_advisories("some-other-service", SNAPSHOT, _name("Zed"), PROFILE) == []


def test_every_rule_cites_a_source_the_service_lists() -> None:
    for rule in RULES:
        service = get_service(rule.service_slug)
        assert service is not None, rule.code
        assert rule.source.url in {s["url"] for s in service.sources}, rule.code
        assert rule.source.checked_on, rule.code
