#!/usr/bin/env python3
"""Prove the hashed lock installs with no package index: a wheelhouse and nothing else.

    scripts/check_offline_install.py

The Dockerfile and CI install with `--require-hashes` and the project itself
with `--no-build-isolation`, so that a build never fetches anything unpinned.
That is a claim; this checks it. It downloads every pinned wheel once (the only
step that uses the network, and `--only-binary=:all:` makes a dependency that
ships no wheel fail here rather than build from source), then, in a fresh
virtual environment with the package index switched off and any proxy pointed
at a dead port:

1. installs `requirements.lock` and `build-requirements.lock` from the wheelhouse
   with `--require-hashes` (a wheel whose hash is not in the lock is refused);
2. installs the project from a copy of `backend/` with `--no-deps
   --no-build-isolation`;
3. imports the application.

If any step reaches for the network it fails. Exit code 0 when the whole chain
works. It needs about a minute and a few hundred MB in a temporary directory,
which is removed afterwards. The development lock is not covered: only what
ships.
"""

import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BACKEND = ROOT / "backend"
LOCKS = ("requirements.lock", "build-requirements.lock")
DEAD_PROXY = "http://127.0.0.1:9"  # the discard port: nothing listens, so any request fails


def download_command(python: str, wheelhouse: Path) -> list[str]:
    cmd = [python, "-m", "pip", "download", "--quiet", "--require-hashes", "--only-binary=:all:"]
    for lock in LOCKS:
        cmd += ["-r", str(BACKEND / lock)]
    return [*cmd, "-d", str(wheelhouse)]


def install_lock_command(venv_python: Path, wheelhouse: Path, lock: str) -> list[str]:
    return [
        str(venv_python), "-m", "pip", "install", "--quiet", "--no-index",
        "--find-links", str(wheelhouse), "--require-hashes", "-r", str(BACKEND / lock),
    ]  # fmt: skip


def install_project_command(venv_python: Path, wheelhouse: Path, source: Path) -> list[str]:
    return [
        str(venv_python), "-m", "pip", "install", "--quiet", "--no-index",
        "--find-links", str(wheelhouse), "--no-deps", "--no-build-isolation", str(source),
    ]  # fmt: skip


def offline_env() -> dict[str, str]:
    env = dict(os.environ)
    env.update(
        PIP_NO_INDEX="1",
        PIP_DISABLE_PIP_VERSION_CHECK="1",
        RINAVI_ENVIRONMENT="test",  # the app refuses to start without an explicit environment
        HTTP_PROXY=DEAD_PROXY,
        HTTPS_PROXY=DEAD_PROXY,
        http_proxy=DEAD_PROXY,
        https_proxy=DEAD_PROXY,
    )
    env.pop("PIP_INDEX_URL", None)
    env.pop("PIP_EXTRA_INDEX_URL", None)
    return env


def _run(step: str, cmd: list[str], *, env: dict[str, str] | None = None) -> None:
    print(f"==> {step}", flush=True)
    result = subprocess.run(cmd, env=env, capture_output=True, text=True, check=False)
    if result.returncode != 0:
        print(result.stdout[-2000:])
        print(result.stderr[-4000:], file=sys.stderr)
        raise SystemExit(f"FAILED: {step}")


def main() -> int:
    with tempfile.TemporaryDirectory(prefix="rinavi-offline-") as tmp_name:
        tmp = Path(tmp_name)
        wheelhouse, venv, source = tmp / "wheelhouse", tmp / "venv", tmp / "backend"
        _run("download the pinned wheels (the only step that uses the network)",
             download_command(sys.executable, wheelhouse))
        _run("create a fresh virtual environment", [sys.executable, "-m", "venv", str(venv)])
        venv_python = venv / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
        env = offline_env()
        for lock in LOCKS:
            _run(f"install {lock} offline with hashes required",
                 install_lock_command(venv_python, wheelhouse, lock), env=env)
        shutil.copytree(
            BACKEND, source,
            ignore=shutil.ignore_patterns("__pycache__", "build", "*.egg-info", "tests", ".venv"),
        )  # fmt: skip
        _run("install the project offline without build isolation",
             install_project_command(venv_python, wheelhouse, source), env=env)
        _run("import the application",
             [str(venv_python), "-c", "import app.main"], env=env)
    print("OK: the hashed lock installs from a wheelhouse with the package index off.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
