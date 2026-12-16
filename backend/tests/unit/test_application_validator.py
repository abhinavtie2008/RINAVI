import copy

from app.modules.applications.service import _snapshot
from app.modules.applications.validator import _FORMAT_PATTERNS, validate_draft
from app.modules.catalog.loader import get_latest_pack

PACK = get_latest_pack("delhi-income-certificate")
assert PACK is not None
SNAPSHOT = _snapshot(PACK)
REQUIRED_FIELD_IDS = {f["id"] for f in SNAPSHOT["fields"] if f["required"]}


def test_empty_draft_reports_required_fields_declaration_and_checklist() -> None:
    issues = validate_draft(SNAPSHOT, {}, False, {}, {}, {})
    codes = {issue["code"] for issue in issues}
    assert "field_required" in codes
    assert "declaration_missing" in codes
    assert "checklist_requirement_unmet" in codes
    required = {i["field_id"] for i in issues if i["code"] == "field_required"}
    assert required == REQUIRED_FIELD_IDS
    groups = {
        i["group_id"] for i in issues if i["code"] == "checklist_requirement_unmet"
    }
    assert groups == {
        g["id"] for g in SNAPSHOT["checklist_groups"] if g["requirement"] == "at_least_one"
    }


def test_invalid_formats_are_flagged_per_field() -> None:
    values = {
        "date_of_birth": {"value": "12/03/1994", "origin": "citizen"},
        "annual_income": {"value": "Rs. 1,20,000", "origin": "citizen"},
    }
    issues = validate_draft(SNAPSHOT, values, True, {}, {}, {})
    format_issues = [i for i in issues if i["code"] == "field_format_invalid"]
    assert {i["field_id"] for i in format_issues} == {
        "date_of_birth",
        "annual_income",
    }


def test_format_patterns_cover_vocabulary() -> None:
    assert _FORMAT_PATTERNS["numeric"].fullmatch("120000")
    assert not _FORMAT_PATTERNS["numeric"].fullmatch("1,20,000")
    assert _FORMAT_PATTERNS["date"].fullmatch("1994-03-12")
    assert not _FORMAT_PATTERNS["date"].fullmatch("12/03/1994")
    assert _FORMAT_PATTERNS["aadhaar"].fullmatch("123456789012")
    assert not _FORMAT_PATTERNS["aadhaar"].fullmatch("1234 5678 9012")
    assert _FORMAT_PATTERNS["text"].fullmatch("Scholarship application")


def test_format_patterns_accept_only_ascii_digits() -> None:
    # \d alone also matches Devanagari and Arabic-Indic numerals.
    assert not _FORMAT_PATTERNS["numeric"].fullmatch("\u0967\u0968\u0966\u0966\u0966\u0966")
    assert not _FORMAT_PATTERNS["aadhaar"].fullmatch("\u0661" * 12)
    assert not _FORMAT_PATTERNS["date"].fullmatch("\u0662\u0660\u0662\u0666-11-02")


def test_non_ascii_digits_are_flagged_as_invalid_format() -> None:
    devanagari = "\u0967\u0968\u0966\u0966\u0966\u0966"
    values = {"annual_income": {"value": devanagari, "origin": "citizen"}}
    issues = validate_draft(SNAPSHOT, values, True, {}, {}, {})
    assert any(
        i["code"] == "field_format_invalid" and i["field_id"] == "annual_income"
        for i in issues
    )


def test_unknown_field_format_is_reported_not_raised() -> None:
    # A pack that uses a format this validator does not know must degrade to an
    # issue. Raising KeyError turned every validate/export/complete request for
    # that service into a 500.
    snapshot = copy.deepcopy(SNAPSHOT)
    field = next(f for f in snapshot["fields"] if f["id"] == "applicant_name")
    field["format"] = "email"
    values = {"applicant_name": {"value": "asha@example.com", "origin": "citizen"}}

    issues = validate_draft(snapshot, values, True, {}, {}, {})

    assert any(
        i["code"] == "unknown_format" and i["field_id"] == "applicant_name"
        for i in issues
    )


def test_profile_value_that_is_no_longer_confirmed_is_flagged_with_its_own_message() -> None:
    values = {"applicant_name": {"value": "Asha Devi", "origin": "profile"}}

    gone = validate_draft(SNAPSHOT, values, True, {}, {}, {})
    changed = validate_draft(SNAPSHOT, values, True, {}, {}, {"full_name": "Asha D"})

    def message(issues: list[dict]) -> str:
        return next(
            i["message"]
            for i in issues
            if i["code"] == "value_diverges_from_profile"
            and i["field_id"] == "applicant_name"
        )

    assert "no longer a confirmed profile value" in message(gone)
    assert "no longer matches your profile" in message(changed)


def test_citizen_value_on_bound_field_is_flagged() -> None:
    values = {"applicant_name": {"value": "Fake Name", "origin": "citizen"}}
    issues = validate_draft(SNAPSHOT, values, True, {}, {}, {"full_name": "Asha Devi"})
    assert any(
        i["code"] == "value_not_source_linked" and i["field_id"] == "applicant_name"
        for i in issues
    )


def test_deliberate_override_of_a_profile_bound_field_is_not_flagged() -> None:
    values = {
        "applicant_name": {
            "value": "Asha D. Sharma",
            "origin": "citizen",
            "overrides_profile": True,
        }
    }
    issues = validate_draft(SNAPSHOT, values, True, {}, {}, {"full_name": "Asha Devi"})
    assert not any(i["field_id"] == "applicant_name" for i in issues)


def test_override_is_still_checked_for_format_and_emptiness() -> None:
    values = {
        "annual_income": {
            "value": "1,20,000",
            "origin": "citizen",
            "overrides_profile": True,
        }
    }
    issues = validate_draft(
        SNAPSHOT, values, True, {}, {}, {"annual_income": "120000"}
    )
    assert any(
        i["code"] == "field_format_invalid" and i["field_id"] == "annual_income"
        for i in issues
    )


def test_diverged_profile_value_is_flagged() -> None:
    values = {"applicant_name": {"value": "Asha Devi", "origin": "profile"}}
    issues = validate_draft(
        SNAPSHOT, values, True, {}, {}, {"full_name": "Asha Devi Sharma"}
    )
    assert any(
        i["code"] == "value_diverges_from_profile" and i["field_id"] == "applicant_name"
        for i in issues
    )


def test_unavailable_linked_document_is_flagged() -> None:
    issues = validate_draft(
        SNAPSHOT,
        {},
        True,
        {"income_evidence": ["doc-1"]},
        {"doc-1": "unavailable"},
        {},
    )
    assert any(
        i["code"] == "document_unavailable" and i["document_id"] == "doc-1"
        for i in issues
    )


def test_valid_draft_has_no_issues() -> None:
    profile = {
        "full_name": "Asha Devi",
        "father_name": "Rajesh Devi",
        "date_of_birth": "1994-03-12",
        "gender": "female",
        "address": "14, Nehru Colony, Example Nagar",
        "annual_income": "120000",
    }
    values = {
        field["id"]: {"value": profile[field["binding"]], "origin": "profile"}
        for field in SNAPSHOT["fields"]
        if field["binding"] is not None
    }
    values["occupation"] = {"value": "Private service", "origin": "citizen"}
    values["purpose"] = {"value": "Scholarship application", "origin": "citizen"}
    issues = validate_draft(
        SNAPSHOT,
        values,
        True,
        {
            "identity_proof": ["doc-1"],
            "residence_proof": ["doc-1"],
            "income_evidence": ["doc-2"],
        },
        {"doc-1": "available", "doc-2": "available"},
        profile,
    )
    assert issues == []


def test_unavailable_document_in_an_optional_group_is_flagged() -> None:
    snapshot = copy.deepcopy(SNAPSHOT)
    # The shipped pack already carries this optional group; appending a
    # second with the same id makes validate_draft walk it twice and report
    # the same document twice.
    ghost = "11111111-1111-1111-1111-111111111111"

    issues = validate_draft(
        snapshot, {}, True, {"photograph": [ghost]}, {ghost: "unavailable"}, {}
    )

    assert [
        (i["code"], i["group_id"], i["document_id"])
        for i in issues
        if i["group_id"] == "photograph"
    ] == [("document_unavailable", "photograph", ghost)]


def test_empty_optional_group_and_available_document_raise_nothing() -> None:
    snapshot = copy.deepcopy(SNAPSHOT)
    doc = "22222222-2222-2222-2222-222222222222"

    assert not [
        i
        for i in validate_draft(snapshot, {}, True, {}, {}, {})
        if i["group_id"] == "photograph"
    ]
    assert not [
        i
        for i in validate_draft(
            snapshot, {}, True, {"photograph": [doc]}, {doc: "available"}, {}
        )
        if i["group_id"] == "photograph"
    ]


def test_impossible_calendar_dates_are_flagged_as_invalid_format() -> None:
    # The date pattern only checks shape, so these used to validate cleanly.
    for raw in ("9999-99-99", "2026-02-30", "2026-13-45", "0000-00-00", "2023-02-29"):
        values = {"date_of_birth": {"value": raw, "origin": "citizen"}}
        issues = validate_draft(SNAPSHOT, values, True, {}, {}, {})
        assert any(
            i["code"] == "field_format_invalid" and i["field_id"] == "date_of_birth"
            for i in issues
        ), raw


def test_real_calendar_dates_stay_valid() -> None:
    for raw in ("1994-03-12", "2024-02-29", " 1999-12-31 "):
        values = {"date_of_birth": {"value": raw, "origin": "citizen"}}
        issues = validate_draft(SNAPSHOT, values, True, {}, {}, {})
        assert not any(
            i["code"] == "field_format_invalid" and i["field_id"] == "date_of_birth"
            for i in issues
        ), raw


def _dob_draft(value: str, origin: str = "citizen") -> dict[str, dict[str, str]]:
    return {"date_of_birth": {"value": value, "origin": origin}}


def test_a_date_of_birth_in_the_future_is_a_hard_error() -> None:
    from datetime import date

    today = date(2026, 12, 16)
    issues = validate_draft(
        SNAPSHOT, _dob_draft("2030-01-01"), True, {}, {}, {}, today=today
    )
    found = [i for i in issues if i["code"] == "date_in_future"]
    assert [i["field_id"] for i in found] == ["date_of_birth"]
    assert "future" in found[0]["message"]
    # One error per field: the format rule does not also fire.
    assert not any(
        i["field_id"] == "date_of_birth" and i["code"] != "date_in_future"
        for i in issues
    )


def test_a_date_of_birth_today_tomorrow_or_in_the_past_is_accepted() -> None:
    from datetime import date

    today = date(2026, 12, 16)
    for accepted in ("1994-03-12", "2026-12-16", "2026-12-17"):
        issues = validate_draft(
            SNAPSHOT, _dob_draft(accepted), True, {}, {}, {}, today=today
        )
        assert not any(i["code"] == "date_in_future" for i in issues), accepted
    # Two days ahead is beyond the clock slack.
    issues = validate_draft(
        SNAPSHOT, _dob_draft("2026-12-18"), True, {}, {}, {}, today=today
    )
    assert any(i["code"] == "date_in_future" for i in issues)


def test_the_future_date_rule_applies_to_the_date_of_birth_only() -> None:
    from datetime import date

    snapshot = copy.deepcopy(SNAPSHOT)
    for field in snapshot["fields"]:
        if field["id"] == "date_of_birth":
            field["binding"] = None  # a date that is not a date of birth
    issues = validate_draft(
        snapshot, _dob_draft("2030-01-01"), True, {}, {}, {}, today=date(2026, 12, 16)
    )
    assert not any(i["code"] == "date_in_future" for i in issues)


def test_a_profile_date_of_birth_in_the_future_is_flagged_too() -> None:
    from datetime import date

    issues = validate_draft(
        SNAPSHOT,
        _dob_draft("2030-01-01", origin="profile"),
        True,
        {},
        {},
        {"date_of_birth": "2030-01-01"},
        today=date(2026, 12, 16),
    )
    assert any(i["code"] == "date_in_future" for i in issues)
