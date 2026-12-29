"""Every audit call site stays inside the detail-key allowlist, which has no dead rows."""

import ast
from pathlib import Path

import pytest

from app.modules.audit.details import ALLOWED_DETAILS, split_details

APP = Path(__file__).resolve().parents[2] / "app"


def _call_sites() -> list[tuple[str, int, ast.Call]]:
    sites = []
    for path in sorted(APP.rglob("*.py")):
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if not isinstance(node, ast.Call):
                continue
            name = getattr(node.func, "id", getattr(node.func, "attr", None))
            if name == "emit_audit":
                sites.append((str(path.relative_to(APP)), node.lineno, node))
    return sites


def _actions(call: ast.Call, where: str) -> set[str]:
    action = next((k.value for k in call.keywords if k.arg == "action"), None)
    assert action is not None, f"{where}: emit_audit without an action"
    found = {
        n.value
        for n in ast.walk(action)
        if isinstance(n, ast.Constant) and isinstance(n.value, str)
    }
    assert found, f"{where}: the action must be a string literal (or a choice between literals)"
    return found


def _keys(call: ast.Call, where: str) -> set[str]:
    details = next((k.value for k in call.keywords if k.arg == "details"), None)
    if details is None:
        return set()
    assert isinstance(details, ast.Dict), f"{where}: details must be a dict literal"
    keys: set[str] = set()
    for key in details.keys:
        assert isinstance(key, ast.Constant) and isinstance(key.value, str), (
            f"{where}: detail keys must be string literals (no ** expansion, no computed keys)"
        )
        keys.add(key.value)
    return keys


def test_the_scan_finds_the_call_sites() -> None:
    # Guards the guard: if the walk silently found nothing, the tests below would pass for free.
    assert len(_call_sites()) >= 30


def test_every_call_site_conforms_to_the_allowlist() -> None:
    problems = []
    used: set[str] = set()
    for file, line, call in _call_sites():
        where = f"{file}:{line}"
        keys = _keys(call, where)
        for action in _actions(call, where):
            used.add(action)
            if action not in ALLOWED_DETAILS:
                problems.append(f"{where}: action {action!r} is not in ALLOWED_DETAILS")
            elif not keys <= ALLOWED_DETAILS[action]:
                extra = sorted(keys - ALLOWED_DETAILS[action])
                problems.append(f"{where}: {action!r} writes keys not allowed: {extra}")
    assert not problems, "\n".join(problems)


def test_no_allowlist_row_is_dead() -> None:
    used = {a for _, _, call in _call_sites() for a in _actions(call, "?")}
    assert set(ALLOWED_DETAILS) <= used, sorted(set(ALLOWED_DETAILS) - used)


def test_an_allowed_key_is_kept_and_an_unknown_one_is_refused() -> None:
    kept, refused = split_details(
        "consent.granted", {"purpose": "profile.storage", "note": "anything"}
    )
    assert kept == {"purpose": "profile.storage"}
    assert refused == ["note"]


@pytest.mark.parametrize("details", [None, {}])
def test_no_details_is_fine(details: object) -> None:
    assert split_details("identity.signed_out", details) == ({}, [])  # type: ignore[arg-type]


def test_an_unlisted_action_keeps_no_details_at_all() -> None:
    kept, refused = split_details("made.up", {"a": 1, "b": 2})
    assert kept == {}
    assert refused == ["a", "b"]
