import json
from pathlib import Path

import pytest

from app.modules.catalog import loader
from app.modules.catalog.loader import CatalogError


def test_list_services_finds_delhi_income_certificate() -> None:
    services = loader.list_services()
    assert {service.slug for service in services} >= {"delhi-income-certificate"}
    service = next(s for s in services if s.slug == "delhi-income-certificate")
    assert service.geography == "Delhi"
    assert service.latest_version == "1.0.0"


def test_get_latest_pack_parses_fields_and_groups() -> None:
    pack = loader.get_latest_pack("delhi-income-certificate")
    assert pack is not None
    assert pack.pack_version == "1.0.0"
    field_ids = [field.id for field in pack.fields]
    assert "applicant_name" in field_ids
    assert "purpose" in field_ids
    applicant = next(f for f in pack.fields if f.id == "applicant_name")
    assert applicant.binding == "full_name"
    assert applicant.required is True
    groups = {group.id: group for group in pack.checklist_groups}
    assert groups["income_evidence"].requirement == "at_least_one"
    assert groups["income_evidence"].accepted_classifications == ["income"]
    assert pack.declaration["required"] is True


def test_unknown_service_and_version_return_none() -> None:
    assert loader.get_service("no-such-service") is None
    assert loader.get_latest_pack("no-such-service") is None
    assert loader.get_pack("delhi-income-certificate", "0.0.1") is None


def test_corrupt_pack_raises_catalog_error(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    service_dir = tmp_path / "edistrict" / "income-certificate"
    (service_dir / "versions" / "1.0.0").mkdir(parents=True)
    (service_dir / "service.json").write_text(
        '{"slug": "delhi-income-certificate", "latest_version": "1.0.0"}',
        encoding="utf-8",
    )
    (service_dir / "versions" / "1.0.0" / "service_pack.json").write_text(
        "{this is not json", encoding="utf-8"
    )
    monkeypatch.setattr(loader, "CATALOG_ROOT", tmp_path)
    loader.list_services.cache_clear()
    loader.get_pack.cache_clear()
    with pytest.raises(CatalogError):
        loader.get_pack("delhi-income-certificate", "1.0.0")


def _write_service(root: Path, slug: str) -> Path:
    service_dir = root / "edistrict" / slug
    version_dir = service_dir / "versions" / "1.0.0"
    version_dir.mkdir(parents=True)
    (service_dir / "service.json").write_text(
        json.dumps({"slug": slug, "latest_version": "1.0.0"}), encoding="utf-8"
    )
    (version_dir / "service_pack.json").write_text(
        json.dumps(
            {
                "pack_version": "1.0.0",
                "service_slug": slug,
                "guidance": {},
                "checklist_groups": [],
                "form_template": {"fields": [], "declaration": {}},
            }
        ),
        encoding="utf-8",
    )
    return service_dir


def test_version_cannot_read_another_services_pack(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # `version` is stored in drafts and packet snapshots, so it is untrusted.
    # Joined straight into a path, a separator walks out of this service's
    # directory and reads a sibling service's pack.
    _write_service(tmp_path, "own-service")
    _write_service(tmp_path, "other-service")
    monkeypatch.setattr(loader, "CATALOG_ROOT", tmp_path)
    loader.list_services.cache_clear()
    loader.get_pack.cache_clear()

    escaped = loader.get_pack("own-service", "../../other-service/versions/1.0.0")

    assert escaped is None


def test_pack_naming_an_unknown_classification_is_rejected(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # A misspelt classification gates nothing (no document matches it) or
    # blocks the group forever, and either way the failure is silent.
    service_dir = _write_service(tmp_path, "own-service")
    pack_path = service_dir / "versions" / "1.0.0" / "service_pack.json"
    data = json.loads(pack_path.read_text(encoding="utf-8"))
    data["checklist_groups"] = [
        {
            "id": "residence_proof",
            "label": "Residence proof",
            "requirement": "at_least_one",
            "accepted_classifications": ["residance"],
        }
    ]
    pack_path.write_text(json.dumps(data), encoding="utf-8")
    monkeypatch.setattr(loader, "CATALOG_ROOT", tmp_path)
    loader.list_services.cache_clear()
    loader.get_pack.cache_clear()

    with pytest.raises(CatalogError, match="residance"):
        loader.get_pack("own-service", "1.0.0")


def test_pack_naming_an_unknown_requirement_is_rejected(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # The validator treats every value other than "at_least_one" as optional,
    # so a misspelt requirement would switch a mandatory group off silently.
    service_dir = _write_service(tmp_path, "own-service")
    pack_path = service_dir / "versions" / "1.0.0" / "service_pack.json"
    data = json.loads(pack_path.read_text(encoding="utf-8"))
    data["checklist_groups"] = [
        {
            "id": "residence_proof",
            "label": "Residence proof",
            "requirement": "atleast_one",
            "accepted_classifications": ["residence"],
        }
    ]
    pack_path.write_text(json.dumps(data), encoding="utf-8")
    monkeypatch.setattr(loader, "CATALOG_ROOT", tmp_path)
    loader.list_services.cache_clear()
    loader.get_pack.cache_clear()

    with pytest.raises(CatalogError, match="atleast_one"):
        loader.get_pack("own-service", "1.0.0")


def _knowledge_pack(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, **knowledge: object
) -> None:
    service_dir = _write_service(tmp_path, "own-service")
    pack_path = service_dir / "versions" / "1.0.0" / "service_pack.json"
    data = json.loads(pack_path.read_text(encoding="utf-8"))
    data.update(knowledge)
    pack_path.write_text(json.dumps(data), encoding="utf-8")
    monkeypatch.setattr(loader, "CATALOG_ROOT", tmp_path)
    loader.list_services.cache_clear()
    loader.get_pack.cache_clear()


def test_pack_without_knowledge_keys_still_loads(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # ADR-0005 rule 1: every key is optional, and a pack without them behaves
    # exactly as before. Old snapshots rely on this.
    _knowledge_pack(tmp_path, monkeypatch)
    pack = loader.get_pack("own-service", "1.0.0")
    assert pack is not None
    assert pack.knowledge is None


def test_pack_knowledge_keys_are_parsed(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _knowledge_pack(
        tmp_path,
        monkeypatch,
        rejection_reasons=[
            {"reason": "Income proof does not match", "remedy": "Attach the salary slip"}
        ],
        correction_path={"steps": ["Correct the draft"], "window": "30 days"},
        renewal={"required": False, "steps": [], "valid_for": "1 year"},
        complaint_channels=[
            {"label": "CPGRAMS", "url": "https://pgportal.gov.in/"}
        ],
        last_verified={
            "date": "2026-11-20",
            "source": "https://edistrict.delhigovt.nic.in/",
        },
    )

    pack = loader.get_pack("own-service", "1.0.0")

    assert pack is not None
    knowledge = pack.knowledge
    assert knowledge is not None

    reasons = knowledge.rejection_reasons
    assert reasons is not None
    assert reasons[0].remedy == "Attach the salary slip"
    correction = knowledge.correction_path
    assert correction is not None
    assert correction.steps == ["Correct the draft"]
    assert correction.window == "30 days"
    renewal = knowledge.renewal
    assert renewal is not None
    assert renewal.required is False
    assert renewal.steps == []
    assert renewal.valid_for == "1 year"
    channels = knowledge.complaint_channels
    assert channels is not None
    assert channels[0].url == "https://pgportal.gov.in/"
    verified = knowledge.last_verified
    assert verified is not None
    assert verified.date == "2026-11-20"


@pytest.mark.parametrize(
    ("key", "match"),
    [
        # A date that is not ISO would sort and display wrongly.
        (
            {"last_verified": {"date": "02-12-2026", "source": "https://x.gov.in"}},
            "last_verified.date",
        ),
        # A citation that does not open is not a citation.
        ({"last_verified": {"date": "2026-12-02", "source": "x.gov.in"}}, "last_verified.source"),
        # A misspelt field would silently drop the citizen-facing remedy.
        ({"rejection_reasons": [{"reason": "r", "rememdy": "m"}]}, "missing key"),
        ({"rejection_reasons": []}, "non-empty list"),
        ({"correction_path": {"window": "30 days"}}, "missing key"),
        ({"renewal": {"required": "yes", "steps": []}}, "true or false"),
        ({"complaint_channels": {"label": "CPGRAMS"}}, "complaint_channels"),
    ],
)
def test_malformed_knowledge_key_is_rejected(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    key: dict[str, object],
    match: str,
) -> None:
    # ADR-0005 rule 2: a present-but-malformed key fails loudly at load rather
    # than degrading the page.
    _knowledge_pack(tmp_path, monkeypatch, **key)

    with pytest.raises(CatalogError, match=match):
        loader.get_pack("own-service", "1.0.0")


_GOOD_FIELD = {
    "id": "purpose",
    "label": "Purpose",
    "binding": None,
    "required": True,
    "format": "text",
}


def _load_with_fields(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, fields: list[object]
) -> loader.ServicePack | None:
    # A fresh root per call, so one test can load several packs in turn.
    root = tmp_path / f"catalog-{len(list(tmp_path.iterdir()))}"
    service_dir = _write_service(root, "own-service")
    pack_path = service_dir / "versions" / "1.0.0" / "service_pack.json"
    data = json.loads(pack_path.read_text(encoding="utf-8"))
    data["form_template"]["fields"] = fields
    pack_path.write_text(json.dumps(data), encoding="utf-8")
    monkeypatch.setattr(loader, "CATALOG_ROOT", root)
    loader.list_services.cache_clear()
    loader.get_pack.cache_clear()
    return loader.get_pack("own-service", "1.0.0")


def test_a_well_formed_field_loads(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    pack = _load_with_fields(
        tmp_path,
        monkeypatch,
        [_GOOD_FIELD, {**_GOOD_FIELD, "id": "dob", "binding": "date_of_birth", "format": "date"}],
    )

    assert pack is not None
    assert [(f.id, f.binding, f.required, f.format) for f in pack.fields] == [
        ("purpose", None, True, "text"),
        ("dob", "date_of_birth", True, "date"),
    ]


@pytest.mark.parametrize("required", ["false", "true", 0, 1, None, []])
def test_a_required_flag_that_is_not_a_boolean_is_rejected(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, required: object
) -> None:
    # `"false"` is truthy; accepted, it silently made an optional field required.
    with pytest.raises(CatalogError, match=r"fields\[0\]\.required must be true or false"):
        _load_with_fields(tmp_path, monkeypatch, [{**_GOOD_FIELD, "required": required}])


@pytest.mark.parametrize("field_format", ["unknown-format", "", "TEXT", None, 5])
def test_a_format_the_validator_cannot_check_is_rejected(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, field_format: object
) -> None:
    with pytest.raises(CatalogError, match=r"fields\[0\]\.format must be one of"):
        _load_with_fields(tmp_path, monkeypatch, [{**_GOOD_FIELD, "format": field_format}])


def test_a_field_with_a_missing_or_unknown_key_is_rejected(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    missing = {k: v for k, v in _GOOD_FIELD.items() if k != "format"}
    with pytest.raises(CatalogError, match="missing key"):
        _load_with_fields(tmp_path, monkeypatch, [missing])
    with pytest.raises(CatalogError, match="unknown key"):
        _load_with_fields(tmp_path, monkeypatch, [{**_GOOD_FIELD, "placeholder": "x"}])


def test_a_field_that_is_not_an_object_or_has_blank_text_is_rejected(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with pytest.raises(CatalogError, match="must be an object"):
        _load_with_fields(tmp_path, monkeypatch, ["purpose"])
    with pytest.raises(CatalogError, match=r"fields\[0\]\.label must be a non-empty string"):
        _load_with_fields(tmp_path, monkeypatch, [{**_GOOD_FIELD, "label": " "}])
    with pytest.raises(CatalogError, match=r"fields\[0\]\.binding must be a non-empty string"):
        _load_with_fields(tmp_path, monkeypatch, [{**_GOOD_FIELD, "binding": ""}])


def test_field_formats_match_the_validator() -> None:
    from app.modules.applications import validator

    assert loader.FIELD_FORMATS == set(validator._FORMAT_PATTERNS)  # noqa: SLF001
