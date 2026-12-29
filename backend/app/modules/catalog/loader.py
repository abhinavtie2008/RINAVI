import json
import re
from dataclasses import dataclass, replace
from datetime import date
from functools import cache
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from app.modules.documents.extraction import CLASSIFICATIONS

CATALOG_ROOT = Path(__file__).resolve().parents[4] / "catalog" / "services"

# A catalog version is a plain identifier such as "1.0.0". Anything with a
# separator or a parent reference must never be joined into a path.
_VERSION_PATTERN = re.compile(r"[0-9A-Za-z][0-9A-Za-z._-]*")

# `validate_draft` treats anything other than "at_least_one" as optional, so an
# unrecognised value would silently switch a mandatory evidence group off.
_REQUIREMENTS = {"at_least_one", "optional"}


class CatalogError(ValueError):
    pass


@dataclass(frozen=True)
class ServiceMetadata:
    slug: str
    name: str
    geography: str
    department: str
    latest_version: str
    summary: str
    tags: list[str]
    fee: str
    processing_time: str
    sources: list[dict[str, str]]


@dataclass(frozen=True)
class FormField:
    id: str
    label: str
    binding: str | None
    required: bool
    format: str


@dataclass(frozen=True)
class ChecklistGroup:
    id: str
    label: str
    requirement: str
    accepted_classifications: list[str]


# ADR-0005: service knowledge grows by optional additive keys in the pack file.
# None means "the pack does not carry this section"; the UI then shows nothing
# for it. A key that is present but malformed is an error, not a missing
# section, so a typo cannot quietly hide a citizen-facing remedy.


@dataclass(frozen=True)
class RejectionReason:
    reason: str
    remedy: str


@dataclass(frozen=True)
class CorrectionPath:
    steps: list[str]
    window: str | None = None


@dataclass(frozen=True)
class Renewal:
    required: bool
    steps: list[str]
    valid_for: str | None = None


@dataclass(frozen=True)
class ComplaintChannel:
    label: str
    url: str


@dataclass(frozen=True)
class LastVerified:
    date: str
    source: str


@dataclass(frozen=True)
class ServiceKnowledge:
    rejection_reasons: list[RejectionReason] | None = None
    correction_path: CorrectionPath | None = None
    renewal: Renewal | None = None
    complaint_channels: list[ComplaintChannel] | None = None
    last_verified: LastVerified | None = None


@dataclass(frozen=True)
class ServicePack:
    pack_version: str
    service_slug: str
    guidance: dict[str, Any]
    checklist_groups: list[ChecklistGroup]
    fields: list[FormField]
    declaration: dict[str, Any]
    # Defaults to None so drafts and cases stored before ADR-0005, whose
    # snapshots have no knowledge keys, keep loading exactly as they did.
    knowledge: ServiceKnowledge | None = None


def _read_json(path: Path) -> dict[str, Any]:
    try:
        with open(path, encoding="utf-8") as handle:
            data = json.load(handle)
    except (OSError, json.JSONDecodeError) as exc:
        raise CatalogError(f"Invalid catalog file {path}: {exc}") from exc
    if not isinstance(data, dict):
        raise CatalogError(f"Catalog file must contain an object: {path}")
    return data


def _find_service_dir(slug: str) -> Path | None:
    for path in CATALOG_ROOT.rglob("service.json"):
        if _read_json(path).get("slug") == slug:
            return path.parent
    return None


def _metadata(data: dict[str, Any]) -> ServiceMetadata:
    try:
        return ServiceMetadata(
            slug=data["slug"],
            name=data["name"],
            geography=data["geography"],
            department=data["department"],
            latest_version=data["latest_version"],
            summary=data["summary"],
            tags=data["tags"],
            fee=data["fee"],
            processing_time=data["processing_time"],
            sources=data["sources"],
        )
    except KeyError as exc:
        raise CatalogError(f"Service metadata missing key: {exc.args[0]}") from exc


def _checklist_group(data: dict[str, Any]) -> ChecklistGroup:
    group = ChecklistGroup(
        id=data["id"],
        label=data["label"],
        requirement=data["requirement"],
        accepted_classifications=data["accepted_classifications"],
    )
    # A pack is data edited outside the type checker, so a misspelt
    # classification must fail loudly: it either gates nothing or blocks the
    # group forever, and both look like a citizen's mistake at the UI.
    unknown = [
        name for name in group.accepted_classifications if name not in CLASSIFICATIONS
    ]
    if unknown:
        raise CatalogError(
            f"Checklist group {group.id} accepts unknown classifications: "
            f"{', '.join(map(str, unknown))}"
        )
    if group.requirement not in _REQUIREMENTS:
        raise CatalogError(
            f"Checklist group {group.id} has unknown requirement "
            f"{group.requirement!r}; use one of {sorted(_REQUIREMENTS)}"
        )
    return group


def _object(
    value: Any,
    where: str,
    required: set[str] | frozenset[str],
    optional: set[str] | frozenset[str] = frozenset(),
) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise CatalogError(f"{where} must be an object, got {type(value).__name__}")
    missing = sorted(required - set(value))
    if missing:
        raise CatalogError(f"{where} is missing key(s): {', '.join(missing)}")
    unknown = sorted(set(value) - required - optional)
    if unknown:
        raise CatalogError(
            f"{where} has unknown key(s): {', '.join(unknown)}; "
            f"expected {', '.join(sorted(required | optional))}"
        )
    return value


def _text(value: Any, where: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise CatalogError(f"{where} must be a non-empty string")
    return value.strip()


def _text_list(value: Any, where: str, *, allow_empty: bool) -> list[str]:
    if not isinstance(value, list):
        raise CatalogError(f"{where} must be a list of strings")
    if not value and not allow_empty:
        raise CatalogError(f"{where} must list at least one step")
    return [_text(item, f"{where}[{index}]") for index, item in enumerate(value)]


def _url(value: Any, where: str) -> str:
    # Complaints and verification sources are citable links; anything that is
    # not http(s) either does not open or is not a source.
    text = _text(value, where)
    parsed = urlparse(text)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise CatalogError(f"{where} must be an http(s) URL, got {text!r}")
    return text


def _iso_date(value: Any, where: str) -> str:
    text = _text(value, where)
    try:
        date.fromisoformat(text)
    except ValueError as exc:
        raise CatalogError(
            f"{where} must be an ISO date (YYYY-MM-DD), got {text!r}"
        ) from exc
    return text


def _rejection_reason(value: Any, where: str) -> RejectionReason:
    item = _object(value, where, required={"reason", "remedy"})
    return RejectionReason(
        reason=_text(item["reason"], f"{where}.reason"),
        remedy=_text(item["remedy"], f"{where}.remedy"),
    )


def _knowledge(data: dict[str, Any]) -> ServiceKnowledge | None:
    keys = {
        "rejection_reasons",
        "correction_path",
        "renewal",
        "complaint_channels",
        "last_verified",
    }
    if not keys & set(data):
        return None

    knowledge = ServiceKnowledge()

    if "rejection_reasons" in data:
        raw = data["rejection_reasons"]
        if not isinstance(raw, list) or not raw:
            raise CatalogError(
                "rejection_reasons must be a non-empty list"
            )
        knowledge = replace(
            knowledge,
            rejection_reasons=[
                _rejection_reason(item, f"rejection_reasons[{index}]")
                for index, item in enumerate(raw)
            ],
        )

    if "correction_path" in data:
        item = _object(
            data["correction_path"],
            "correction_path",
            required={"steps"},
            optional={"window"},
        )
        correction_path = CorrectionPath(
            steps=_text_list(item["steps"], "correction_path.steps", allow_empty=False),
            window=(
                _text(item["window"], "correction_path.window")
                if "window" in item
                else None
            ),
        )
        knowledge = replace(knowledge, correction_path=correction_path)

    if "renewal" in data:
        item = _object(
            data["renewal"],
            "renewal",
            required={"required", "steps"},
            optional={"valid_for"},
        )
        if not isinstance(item["required"], bool):
            raise CatalogError("renewal.required must be true or false")
        renewal = Renewal(
            required=item["required"],
            steps=_text_list(item["steps"], "renewal.steps", allow_empty=True),
            valid_for=(
                _text(item["valid_for"], "renewal.valid_for")
                if "valid_for" in item
                else None
            ),
        )
        knowledge = replace(knowledge, renewal=renewal)

    if "complaint_channels" in data:
        raw = data["complaint_channels"]
        if not isinstance(raw, list) or not raw:
            raise CatalogError("complaint_channels must be a non-empty list")
        channels = []
        for index, value in enumerate(raw):
            where = f"complaint_channels[{index}]"
            item = _object(value, where, required={"label", "url"})
            channels.append(
                ComplaintChannel(
                    label=_text(item["label"], f"{where}.label"),
                    url=_url(item["url"], f"{where}.url"),
                )
            )
        knowledge = replace(knowledge, complaint_channels=channels)

    if "last_verified" in data:
        item = _object(
            data["last_verified"], "last_verified", required={"date", "source"}
        )
        verified = LastVerified(
            date=_iso_date(item["date"], "last_verified.date"),
            source=_url(item["source"], "last_verified.source"),
        )
        knowledge = replace(knowledge, last_verified=verified)

    return knowledge


# The formats `applications.validator` can check. A pack that names another
# one would be accepted into a draft and then report "cannot be checked
# automatically" on every use, so it is refused when the pack is read.
# `test_field_formats_match_the_validator` keeps the two lists in step.
FIELD_FORMATS = frozenset({"text", "numeric", "date", "aadhaar"})


def _form_field(value: Any, where: str) -> FormField:
    item = _object(
        value, where, required={"id", "label", "binding", "required", "format"}
    )
    # `bool` only: the string "false" is truthy and would turn an optional
    # field into a required one, and 0/1 are not what a pack author means.
    if not isinstance(item["required"], bool):
        raise CatalogError(
            f"{where}.required must be true or false, got {item['required']!r}"
        )
    if item["format"] not in FIELD_FORMATS:
        raise CatalogError(
            f"{where}.format must be one of {', '.join(sorted(FIELD_FORMATS))}, "
            f"got {item['format']!r}"
        )
    binding = item["binding"]
    return FormField(
        id=_text(item["id"], f"{where}.id"),
        label=_text(item["label"], f"{where}.label"),
        binding=None if binding is None else _text(binding, f"{where}.binding"),
        required=item["required"],
        format=item["format"],
    )


def _pack(data: dict[str, Any]) -> ServicePack:
    try:
        template = data["form_template"]
        return ServicePack(
            pack_version=data["pack_version"],
            service_slug=data["service_slug"],
            guidance=data["guidance"],
            checklist_groups=[
                _checklist_group(group) for group in data["checklist_groups"]
            ],
            fields=[
                _form_field(field, f"form_template.fields[{index}]")
                for index, field in enumerate(template["fields"])
            ],
            declaration=template["declaration"],
            knowledge=_knowledge(data),
        )
    except KeyError as exc:
        raise CatalogError(f"Service pack missing key: {exc.args[0]}") from exc


@cache
def list_services() -> list[ServiceMetadata]:
    return [
        _metadata(_read_json(path))
        for path in sorted(CATALOG_ROOT.rglob("service.json"))
    ]


def get_service(slug: str) -> ServiceMetadata | None:
    return next((service for service in list_services() if service.slug == slug), None)


@cache
def get_pack(slug: str, version: str) -> ServicePack | None:
    directory = _find_service_dir(slug)
    if directory is None:
        return None
    # `version` comes from stored drafts and packet snapshots, so treat it as
    # untrusted: without this check a value containing "../" reads a sibling
    # service's pack (or any file named service_pack.json on disk).
    if not _VERSION_PATTERN.fullmatch(version):
        return None
    versions = (directory / "versions").resolve()
    path = (versions / version / "service_pack.json").resolve()
    if versions not in path.parents:
        return None
    if not path.exists():
        return None
    return _pack(_read_json(path))


def get_latest_pack(slug: str) -> ServicePack | None:
    service = get_service(slug)
    if service is None:
        return None
    return get_pack(slug, service.latest_version)
