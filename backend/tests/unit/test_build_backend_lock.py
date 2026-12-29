"""The build backend is pinned and hashed, and every install step uses the pin.

Without `--no-build-isolation`, pip builds the editable install in a throwaway
environment with whatever `setuptools` the range in `pyproject.toml` resolves
to that day, no hashes, so the hashed runtime lock covered everything except
the code that builds the project.
"""

import re
import tomllib
from pathlib import Path

import pytest

BACKEND = Path(__file__).resolve().parents[2]
ROOT = BACKEND.parent
LOCK = BACKEND / "build-requirements.lock"


def _pyproject_pin() -> str:
    data = tomllib.loads((BACKEND / "pyproject.toml").read_text(encoding="utf-8"))
    requires = data["build-system"]["requires"]
    assert len(requires) == 1, requires
    match = re.fullmatch(r"setuptools==([0-9][0-9A-Za-z.]*)", requires[0])
    assert match is not None, f"build-system.requires must pin setuptools exactly: {requires}"
    return match.group(1)


def test_the_build_lock_pins_the_version_pyproject_names() -> None:
    lock = LOCK.read_text(encoding="utf-8")

    match = re.search(r"^setuptools==([0-9][0-9A-Za-z.]*) \\$", lock, re.MULTILINE)

    assert match is not None
    assert match.group(1) == _pyproject_pin()


def test_the_build_lock_carries_sha256_hashes() -> None:
    lock = LOCK.read_text(encoding="utf-8")

    hashes = re.findall(r"--hash=sha256:([0-9a-f]{64})\b", lock)

    # The sdist and the wheel: pip accepts either, so both must be listed.
    assert len(hashes) == 2
    assert len(set(hashes)) == 2


@pytest.mark.parametrize(
    "path",
    [
        BACKEND / "Dockerfile",
        ROOT / ".github" / "workflows" / "ci.yml",
        ROOT / "scripts" / "bootstrap.sh",
    ],
    ids=lambda path: path.name,
)
def test_every_editable_install_uses_the_locked_build_backend(path: Path) -> None:
    text = path.read_text(encoding="utf-8")
    installs = re.findall(r"pip install[^\n&]*-e \.", text)

    assert installs, f"{path.name} no longer has an editable install to check"
    assert all("--no-build-isolation" in line for line in installs), installs
    assert text.count("-r build-requirements.lock") == len(installs)
