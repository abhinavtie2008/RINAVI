"""The command's arguments: destructive options are explicit and bounded."""

import importlib.util
from pathlib import Path

import pytest


def _load_script():
    path = Path(__file__).resolve().parents[3] / "scripts" / "run_retention.py"
    spec = importlib.util.spec_from_file_location("run_retention", path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_defaults_delete_everything_dead_but_never_audit_rows() -> None:
    args = _load_script()._parse_args([])
    assert args.dry_run is False
    assert args.only is None
    assert args.blob_grace_minutes == 60
    assert args.audit_older_than_days is None


def test_flags_are_accepted() -> None:
    args = _load_script()._parse_args(
        ["--dry-run", "--only", "blobs", "--only", "sessions", "--audit-older-than-days", "400"]
    )
    assert args.dry_run is True
    assert args.only == ["blobs", "sessions"]
    assert args.audit_older_than_days == 400


@pytest.mark.parametrize("value", ["0", "4", "-10"])
def test_a_grace_shorter_than_an_upload_can_take_is_refused(value: str) -> None:
    with pytest.raises(SystemExit):
        _load_script()._parse_args(["--blob-grace-minutes", value])


@pytest.mark.parametrize("value", ["0", "-1"])
def test_an_audit_retention_below_one_day_is_refused(value: str) -> None:
    with pytest.raises(SystemExit):
        _load_script()._parse_args(["--audit-older-than-days", value])


def test_an_unknown_step_is_refused() -> None:
    with pytest.raises(SystemExit):
        _load_script()._parse_args(["--only", "audit"])
