"""Which detail keys each audit action may carry.

`redact()` hides identifying *values*; this decides which *keys* can be written
at all. An action not listed here, or a key not listed for its action, never
reaches the trail: a new call site cannot start recording something nobody
reviewed just by adding a dictionary entry. `tests/unit/test_audit_details.py`
reads every `emit_audit` call in the source and fails if one of them does not
conform, so the allowlist and the code cannot drift apart.

Adding an action or a key is a deliberate change here, reviewed like a schema
change (docs/compliance/data-map.md §3.6 lists what the trail may hold).
"""

from typing import Any

NO_DETAILS: frozenset[str] = frozenset()

ALLOWED_DETAILS: dict[str, frozenset[str]] = {
    "account.deleted": frozenset({"email"}),  # redacted to the marker before it is stored
    "application.case_created": frozenset({"service_slug"}),
    "application.declaration_updated": frozenset({"confirmed"}),
    "application.document_linked": frozenset({"group_id", "document_id"}),
    "application.document_unlinked": frozenset({"group_id", "document_id"}),
    "application.draft_created": frozenset({"service_slug"}),
    "application.draft_deleted": frozenset({"service_slug", "bulk"}),
    "application.draft_exported": frozenset({"service_slug"}),
    "application.draft_field_updated": frozenset({"field_id"}),
    "application.draft_refreshed": frozenset({"service_slug"}),
    "consent.granted": frozenset({"purpose"}),
    "consent.withdrawn": frozenset({"purpose"}),
    "document.deleted": frozenset({"classification"}),
    "document.processed": frozenset({"classification", "retry"}),
    "document.uploaded": frozenset({"content_type", "size_bytes"}),
    "identity.passkey_registered": NO_DETAILS,
    "identity.pilot_invite_issued": frozenset({"label", "expires_at"}),
    "identity.pilot_invite_reissued": frozenset({"label", "expires_at"}),
    "identity.pilot_invite_revoked": frozenset({"label", "reason"}),
    "identity.sessions_revoked": frozenset({"label", "reason"}),
    "identity.signed_in": frozenset({"method", "label"}),
    "identity.signed_out": NO_DETAILS,
    "locker.apply_again": frozenset({"case_id", "draft_id"}),
    "locker.case_deleted": frozenset({"service_slug"}),
    "locker.cases_deleted": frozenset({"count"}),
    "locker.event_recorded": frozenset({"event_type"}),
    "profile.value_confirmed": frozenset({"field_key"}),
    "profile.value_corrected": frozenset({"field_key"}),
    "profile.value_deleted": frozenset({"field_key"}),
    "profile.value_rejected": frozenset({"field_key"}),
    "profile.values_deleted": frozenset({"count"}),
    "profile.values_promoted": frozenset({"field_keys"}),
    "retention.audit_pruned": frozenset({"deleted", "older_than_days"}),
}


def split_details(
    action: str, details: dict[str, Any] | None
) -> tuple[dict[str, Any], list[str]]:
    """Return (the details that may be stored, the key names that were refused)."""
    if not details:
        return {}, []
    allowed = ALLOWED_DETAILS.get(action, NO_DETAILS)
    kept = {key: value for key, value in details.items() if key in allowed}
    refused = sorted(str(key) for key in details if key not in allowed)
    return kept, refused
