import json
from pathlib import Path
from typing import Any

import pytest

from app.modules.catalog import loader
from app.modules.catalog.loader import CatalogError
from app.modules.documents.extraction import CLASSIFICATIONS, FIELD_KEYS

REPO_ROOT = Path(__file__).resolve().parents[3]
PRODUCTION_ROOT = REPO_ROOT / "catalog" / "services"
CANDIDATE_ROOT = REPO_ROOT / "catalog" / "candidates"
CANDIDATE_SLUG = "delhi-domicile-certificate"
CANDIDATE_SERVICE_DIR = CANDIDATE_ROOT / "edistrict" / "domicile-certificate"
ALLOWED_FORMATS = {"text", "numeric", "date", "aadhaar"}


def _load_json(path: Path) -> dict[str, Any]:
    with open(path, encoding="utf-8") as handle:
        return json.load(handle)


def _service() -> dict[str, Any]:
    return _load_json(CANDIDATE_SERVICE_DIR / "service.json")


def _pack_data() -> dict[str, Any]:
    service = _service()
    path = (
        CANDIDATE_SERVICE_DIR
        / "versions"
        / service["latest_version"]
        / "service_pack.json"
    )
    return _load_json(path)


def _service_slugs(root: Path) -> set[str]:
    return {_load_json(path)["slug"] for path in root.rglob("service.json")}


def _clear_caches() -> None:
    loader.list_services.cache_clear()
    loader.get_pack.cache_clear()


def test_candidate_metadata_matches_its_latest_pack() -> None:
    service = _service()
    pack = _pack_data()

    assert service["slug"] == CANDIDATE_SLUG
    assert service["latest_version"] == pack["pack_version"]
    assert pack["service_slug"] == service["slug"]
    assert len(service["sources"]) >= 2
    for source in service["sources"]:
        assert source["title"]
        assert source["url"].startswith("https://")


def test_candidate_pack_loads_through_pack_parser() -> None:
    # `_pack` is the production validator. Re-implementing its rules here would
    # create exactly the drift this contract test exists to catch.
    pack = loader._pack(_pack_data())

    assert pack.service_slug == CANDIDATE_SLUG
    assert pack.pack_version == _service()["latest_version"]
    assert pack.fields
    assert pack.checklist_groups


def test_candidate_fields_use_known_bindings_and_formats() -> None:
    fields = _pack_data()["form_template"]["fields"]
    field_ids = [field["id"] for field in fields]

    assert len(field_ids) == len(set(field_ids))
    for field in fields:
        assert field["label"]
        if field["binding"] is not None:
            assert field["binding"] in FIELD_KEYS
        assert field["format"] in ALLOWED_FORMATS
        assert isinstance(field["required"], bool)
    assert any(field["required"] for field in fields)


def test_candidate_checklist_groups_are_valid() -> None:
    groups = _pack_data()["checklist_groups"]
    group_ids = [group["id"] for group in groups]

    assert len(group_ids) == len(set(group_ids))
    for group in groups:
        assert group["label"]
        assert group["requirement"] in {"at_least_one", "optional"}
        assert isinstance(group["accepted_classifications"], list)
        unknown = set(group["accepted_classifications"]) - set(CLASSIFICATIONS)
        assert not unknown, f"{group['id']} accepts unknown classifications {unknown}"
    assert any(group["requirement"] == "at_least_one" for group in groups)


def test_candidate_declaration_and_guidance_are_present() -> None:
    pack = _pack_data()
    declaration = pack["form_template"]["declaration"]
    guidance = pack["guidance"]

    assert declaration["required"] is True
    assert declaration["text"]
    assert guidance["what_it_is"]
    assert len(guidance["official_channel_steps"]) >= 1
    assert guidance["not_a_submission_notice"]


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("accepted_classifications", ["not-a-real-classification"]),
        ("requirement", "sometimes"),
    ],
)
def test_broken_checklist_group_is_rejected(field: str, value: object) -> None:
    data = _pack_data()
    data["checklist_groups"][0][field] = value

    with pytest.raises(CatalogError):
        loader._pack(data)


def test_candidate_is_hidden_from_production_root() -> None:
    assert loader.CATALOG_ROOT == PRODUCTION_ROOT
    _clear_caches()
    try:
        slugs = {service.slug for service in loader.list_services()}
        assert slugs == _service_slugs(PRODUCTION_ROOT)
        assert CANDIDATE_SLUG not in slugs
        assert loader.get_service(CANDIDATE_SLUG) is None
        assert loader.get_latest_pack(CANDIDATE_SLUG) is None
    finally:
        _clear_caches()


def test_candidate_is_discoverable_from_the_candidate_root() -> None:
    original_root = loader.CATALOG_ROOT
    loader.CATALOG_ROOT = CANDIDATE_ROOT
    _clear_caches()
    try:
        slugs = {service.slug for service in loader.list_services()}
        assert slugs == _service_slugs(CANDIDATE_ROOT)
        assert CANDIDATE_SLUG in slugs
        service = loader.get_service(CANDIDATE_SLUG)
        assert service is not None
        pack = loader.get_latest_pack(CANDIDATE_SLUG)
        assert pack is not None
        assert pack.pack_version == service.latest_version
    finally:
        loader.CATALOG_ROOT = original_root
        _clear_caches()
