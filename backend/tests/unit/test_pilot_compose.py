"""compose.pilot.yaml keeps the production posture, and the check notices when it does not.

Needs the `docker` CLI for `docker compose config`, which resolves the file on the
client and starts nothing; skipped where it is absent.
"""

import copy
import importlib.util
import re
import shutil
from collections.abc import Callable, Iterator
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[3]
pytestmark = pytest.mark.skipif(shutil.which("docker") is None, reason="docker CLI not installed")


def _script():
    spec = importlib.util.spec_from_file_location(
        "check_pilot_compose", REPO / "scripts" / "check_pilot_compose.py"
    )
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture(scope="module")
def script():
    return _script()


@pytest.fixture(scope="module")
def baseline(script) -> dict:
    return script.resolve(script.SAMPLE)


def test_the_committed_file_passes_every_check(script, baseline) -> None:
    assert script.check(baseline) == []
    assert script.check_environment_cannot_override() == []
    assert script.check_required_values_are_required() == []
    assert script.check_example_and_ignores() == []


def _mutated(baseline: dict, mutate) -> dict:
    config = copy.deepcopy(baseline)
    mutate(config)
    return config


@pytest.mark.parametrize(
    ("mutate", "expect"),
    [
        (
            lambda c: c["services"]["backend"]["environment"].update(
                RINAVI_DEV_SIGNIN_ENABLED="true"
            ),
            "DEV_SIGNIN",
        ),
        (
            lambda c: c["services"]["backend"]["environment"].update(
                RINAVI_ENVIRONMENT="development"
            ),
            "ENVIRONMENT",
        ),
        (
            lambda c: c["services"]["backend"]["environment"].update(RINAVI_COOKIE_SECURE="false"),
            "COOKIE_SECURE",
        ),
        (
            lambda c: c["services"]["backend"]["environment"].update(
                RINAVI_PILOT_INVITES_ENABLED="false"
            ),
            "INVITES",
        ),
        (
            lambda c: c["services"]["backend"]["environment"].update(
                RINAVI_STORAGE_ENCRYPTION_KEY="abc"
            ),
            "mounted secret file",
        ),
        (lambda c: c["services"]["backend"].update(secrets=[]), "does not mount"),
        (
            lambda c: c["services"]["postgres"].update(
                ports=[{"host_ip": "127.0.0.1", "published": "5432"}]
            ),
            "postgres publishes a port",
        ),
        (
            lambda c: c["services"]["redis"].update(
                ports=[{"host_ip": "127.0.0.1", "published": "6379"}]
            ),
            "redis publishes a port",
        ),
        (lambda c: c["services"]["web"]["ports"][0].update(host_ip="0.0.0.0"), "beyond loopback"),
        (lambda c: c["services"]["backend"].pop("healthcheck"), "no healthcheck"),
        (lambda c: c["services"]["web"].update(restart="no"), "restart"),
        (lambda c: c["services"]["redis"].update(image="redis:latest"), ":latest"),
        (lambda c: c.update(name="rinavi"), "project name"),
        (lambda c: c["services"].update(extra={}), "unexpected services"),
    ],
)
def test_drift_is_caught(script, baseline, mutate, expect) -> None:
    problems = script.check(_mutated(baseline, mutate))

    assert any(expect in problem for problem in problems), problems


@pytest.fixture
def mutant_file(script, monkeypatch: pytest.MonkeyPatch) -> Iterator[Callable[[str, str], None]]:
    """Point the script at an edited copy of the compose file (same directory,
    so the relative build contexts still resolve), removed afterwards."""
    made: list[Path] = []

    def make(pattern: str, new: str) -> None:
        text = script.COMPOSE.read_text()
        mutated, count = re.subn(pattern, new, text)
        assert count >= 1, pattern
        path = script.COMPOSE.with_name("compose.pilot.mutant.yaml")
        path.write_text(mutated)
        made.append(path)
        monkeypatch.setattr(script, "COMPOSE", path)

    yield make
    for path in made:
        path.unlink(missing_ok=True)


def test_an_environment_override_of_the_posture_is_caught(script, mutant_file) -> None:
    mutant_file(
        r"RINAVI_ENVIRONMENT: production",
        "RINAVI_ENVIRONMENT: ${RINAVI_ENVIRONMENT:-production}",
    )

    assert any("RINAVI_ENVIRONMENT" in p for p in script.check_environment_cannot_override())


def test_a_required_value_that_became_optional_is_caught(script, mutant_file) -> None:
    mutant_file(r"\$\{POSTGRES_PASSWORD:\?[^}]*\}", "${POSTGRES_PASSWORD:-rinavi}")

    assert any("POSTGRES_PASSWORD" in p for p in script.check_required_values_are_required())


def test_the_example_must_list_every_required_variable(script, tmp_path, monkeypatch) -> None:
    stripped = tmp_path / ".env.pilot.example"
    stripped.write_text(
        "".join(
            line + "\n"
            for line in script.EXAMPLE.read_text().splitlines()
            if not line.startswith("RINAVI_WEBAUTHN_RP_ID=")
        )
    )
    monkeypatch.setattr(script, "EXAMPLE", stripped)

    assert any("RINAVI_WEBAUTHN_RP_ID" in p for p in script.check_example_and_ignores())
