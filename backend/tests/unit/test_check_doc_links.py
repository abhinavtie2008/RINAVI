"""scripts/check_doc_links.py: broken relative links are found, everything else is left alone."""

import importlib.util
from pathlib import Path
from types import ModuleType

import pytest

SCRIPT = Path(__file__).resolve().parents[3] / "scripts" / "check_doc_links.py"


def _load() -> ModuleType:
    spec = importlib.util.spec_from_file_location("check_doc_links", SCRIPT)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def links(tmp_path: Path) -> tuple[ModuleType, Path]:
    module = _load()
    module.ROOT = tmp_path
    (tmp_path / "docs").mkdir()
    (tmp_path / "docs" / "exists.md").write_text("# there\n", encoding="utf-8")
    (tmp_path / "docs" / "folder").mkdir()
    return module, tmp_path


def _broken(module: ModuleType, root: Path, body: str) -> list[str]:
    page = root / "docs" / "page.md"
    page.write_text(body, encoding="utf-8")
    return [target for _, target in module.broken_links(page)]


def test_good_links_pass(links: tuple[ModuleType, Path]) -> None:
    module, root = links
    body = (
        "[a](exists.md) [b](exists.md#section) [c](folder) [d](./exists.md) "
        "[e](/docs/exists.md) ![img](exists.md \"title\") [f](exists%2Emd)\n"
    )
    assert _broken(module, root, body) == []


def test_missing_targets_are_reported_with_their_line(links: tuple[ModuleType, Path]) -> None:
    module, root = links
    page = root / "docs" / "page.md"
    page.write_text("fine\n[gone](missing.md)\n[also](folder/nope.md#x)\n", encoding="utf-8")
    assert module.broken_links(page) == [(2, "missing.md"), (3, "folder/nope.md#x")]


def test_web_anchor_mail_code_and_fenced_links_are_ignored(links: tuple[ModuleType, Path]) -> None:
    module, root = links
    body = (
        "[w](https://example.com/x) [a](#anchor) [m](mailto:a@b.c)\n"
        "`[code](missing.md)`\n"
        "```\n[fenced](missing.md)\n```\n"
    )
    assert _broken(module, root, body) == []


def test_a_link_that_leaves_the_repository_is_broken(links: tuple[ModuleType, Path]) -> None:
    module, root = links
    found = _broken(module, root, "[up](../../outside.md)\n")
    assert found == ["../../outside.md (leaves the repository)"]


def test_the_repository_documents_have_no_broken_links() -> None:
    assert _load().main() == 0
