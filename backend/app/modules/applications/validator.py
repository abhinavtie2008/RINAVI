import re
from datetime import date, timedelta
from typing import Any

# str patterns treat `\d` as any Unicode decimal digit, so Devanagari or
# Arabic-Indic numerals passed as "numeric" or "aadhaar" and then reached the
# export and packet unchanged. Portals take ASCII digits, so say so explicitly.
_FORMAT_PATTERNS = {
    "text": re.compile(r".+", re.DOTALL),
    "numeric": re.compile(r"\d+", re.ASCII),
    "date": re.compile(r"\d{4}-\d{2}-\d{2}", re.ASCII),
    "aadhaar": re.compile(r"\d{12}", re.ASCII),
}


def _issue(
    code: str,
    message: str,
    *,
    field_id: str | None = None,
    group_id: str | None = None,
    document_id: str | None = None,
) -> dict[str, Any]:
    return {
        "code": code,
        "field_id": field_id,
        "group_id": group_id,
        "document_id": document_id,
        "message": message,
    }


def _is_real_date(field_format: str, value: str) -> bool:
    """The date pattern only checks shape; reject 2026-02-30 and 9999-99-99 here.

    Document extraction already refuses impossible calendar dates, so a draft
    should not accept what the extractor would have flagged.
    """
    if field_format != "date":
        return True
    try:
        date.fromisoformat(value)
    except ValueError:
        return False
    return True


def _is_future_date_of_birth(binding: str | None, value: str, today: date) -> bool:
    """A date of birth after today cannot be right, whatever the service.

    This is a fact about dates, not a government rule, so it applies to every
    pack through the profile key. One day of slack covers the gap between this
    server's clock and the citizen's (India is ahead of UTC), so a birth on the
    citizen's own "today" is never refused.
    """
    if binding != "date_of_birth":
        return False
    try:
        return date.fromisoformat(value) > today + timedelta(days=1)
    except ValueError:
        return False


def validate_draft(
    snapshot: dict[str, Any],
    values: dict[str, Any],
    declaration_confirmed: bool,
    document_links: dict[str, Any],
    document_states: dict[str, str],
    profile_confirmed: dict[str, str],
    today: date | None = None,
) -> list[dict[str, Any]]:
    today = today or date.today()
    issues: list[dict[str, Any]] = []
    for field in snapshot["fields"]:
        entry = values.get(field["id"])
        if entry is None or entry["value"].strip() == "":
            if field["required"]:
                issues.append(
                    _issue(
                        "field_required",
                        "This field is required.",
                        field_id=field["id"],
                    )
                )
            continue
        pattern = _FORMAT_PATTERNS.get(field["format"])
        if pattern is None:
            # A pack can declare a format this validator does not implement.
            # Report it as an issue rather than raising: a KeyError here turned
            # every validate/export/complete request for that service into a
            # 500, and the value cannot be checked either way.
            issues.append(
                _issue(
                    "unknown_format",
                    "This field cannot be checked automatically. "
                    "Report it to support.",
                    field_id=field["id"],
                )
            )
            continue
        if not pattern.fullmatch(entry["value"].strip()) or not _is_real_date(
            field["format"], entry["value"].strip()
        ):
            issues.append(
                _issue(
                    "field_format_invalid",
                    f"Enter a valid {field['format']} value.",
                    field_id=field["id"],
                )
            )
            continue
        binding = field["binding"]
        if _is_future_date_of_birth(binding, entry["value"].strip(), today):
            issues.append(
                _issue(
                    "date_in_future",
                    "This date of birth is in the future. Check the year, "
                    "then enter the date of birth that is on your documents.",
                    field_id=field["id"],
                )
            )
            continue
        if binding is None:
            continue
        if (
            entry["origin"] == "citizen"
            and binding in profile_confirmed
            and not entry.get("overrides_profile")
        ):
            issues.append(
                _issue(
                    "value_not_source_linked",
                    "This differs from your confirmed profile value. Use the profile value, "
                    "correct it in your profile, or choose to keep your own value.",
                    field_id=field["id"],
                )
            )
        elif entry["origin"] == "profile" and binding not in profile_confirmed:
            issues.append(
                _issue(
                    "value_diverges_from_profile",
                    "This value is no longer a confirmed profile value. "
                    "Refresh the draft to clear it, then enter it again.",
                    field_id=field["id"],
                )
            )
        elif entry["origin"] == "profile" and entry["value"] != profile_confirmed[binding]:
            issues.append(
                _issue(
                    "value_diverges_from_profile",
                    "This value no longer matches your profile. Refresh the draft.",
                    field_id=field["id"],
                )
            )
    if not declaration_confirmed:
        issues.append(
            _issue(
                "declaration_missing", "Confirm the declaration to finish the draft."
            )
        )
    for group in snapshot["checklist_groups"]:
        linked = document_links.get(group["id"], [])
        if not linked:
            if group["requirement"] == "at_least_one":
                issues.append(
                    _issue(
                        "checklist_requirement_unmet",
                        f"Attach at least one document to {group['label']}.",
                        group_id=group["id"],
                    )
                )
            continue
        # Every attached document is checked, optional groups included: a
        # deleted or unprocessed attachment would otherwise reach the packet
        # and export as a bare document id.
        for doc_id in linked:
            if document_states.get(doc_id) == "unavailable":
                issues.append(
                    _issue(
                        "document_unavailable",
                        "An attached document is missing or no longer processed. "
                        "Attach a different one.",
                        group_id=group["id"],
                        document_id=doc_id,
                    )
                )
    return issues
