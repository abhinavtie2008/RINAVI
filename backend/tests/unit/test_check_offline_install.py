"""The offline-install check keeps the properties it claims to prove."""

import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]


def _load():
    spec = importlib.util.spec_from_file_location(
        "check_offline_install", ROOT / "scripts" / "check_offline_install.py"
    )
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_the_locks_it_installs_exist_and_pin_hashes() -> None:
    module = _load()
    for lock in module.LOCKS:
        text = (ROOT / "backend" / lock).read_text(encoding="utf-8")
        assert "--hash=sha256:" in text, lock


def test_the_download_is_hash_checked_and_wheels_only() -> None:
    module = _load()
    cmd = module.download_command("python", Path("wh"))
    assert "--require-hashes" in cmd
    assert "--only-binary=:all:" in cmd


def test_every_install_step_is_offline_and_the_locks_need_hashes() -> None:
    module = _load()
    python, wh = Path("venv/bin/python"), Path("wh")
    for lock in module.LOCKS:
        cmd = module.install_lock_command(python, wh, lock)
        assert "--no-index" in cmd and "--require-hashes" in cmd
    project = module.install_project_command(python, wh, Path("src"))
    assert "--no-index" in project
    assert "--no-build-isolation" in project and "--no-deps" in project


def test_the_environment_blocks_the_network_for_the_install_steps() -> None:
    env = _load().offline_env()
    assert env["PIP_NO_INDEX"] == "1"
    assert env["HTTPS_PROXY"].endswith(":9") and env["HTTP_PROXY"].endswith(":9")
    assert env["RINAVI_ENVIRONMENT"] == "test"
