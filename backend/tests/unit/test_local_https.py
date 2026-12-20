"""The local-only HTTPS overlay stays local-only, and the check notices when it does not.

Needs the `docker` CLI for `docker compose config`, which resolves the files on the
client and starts nothing; skipped where it is absent.
"""

import copy
import importlib.util
import shutil
import subprocess
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[3]


def _compose_available() -> bool:
    if shutil.which("docker") is None:
        return False
    try:
        done = subprocess.run(
            ["docker", "compose", "version"], capture_output=True, timeout=30, check=False
        )
    except (OSError, subprocess.SubprocessError):
        return False
    return done.returncode == 0


pytestmark = pytest.mark.skipif(not _compose_available(), reason="docker compose is not available")


def _script():
    spec = importlib.util.spec_from_file_location(
        "check_local_https", REPO / "scripts" / "check_local_https.py"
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
    return script.resolve(script.sample_env())


def test_the_committed_overlay_passes_every_check(script, baseline) -> None:
    assert script.check(baseline) == []
    assert script.check_environment_cannot_override() == []
    assert script.check_example_and_ignores() == []
    assert script.check_nothing_starts_it() == []


def test_the_only_published_port_is_loopback_8443_on_the_proxy(baseline) -> None:
    published = {
        name: service.get("ports", [])
        for name, service in baseline["services"].items()
        if service.get("ports")
    }

    assert list(published) == ["proxy"]
    assert [(p["host_ip"], p["published"], p["target"]) for p in published["proxy"]] == [
        ("127.0.0.1", "8443", 8443)
    ]


def _mutated(baseline: dict, mutate) -> dict:
    config = copy.deepcopy(baseline)
    mutate(config)
    return config


def _publish(service: str, **port):
    def mutate(c):
        c["services"][service]["ports"] = [
            {"host_ip": "127.0.0.1", "published": "8000", "target": 8000, **port}
        ]

    return mutate


@pytest.mark.parametrize(
    ("mutate", "expect"),
    [
        # Anything beyond the proxy's one loopback port.
        (_publish("backend"), "backend publishes a port"),
        (_publish("web"), "web publishes a port"),
        (_publish("postgres"), "postgres publishes a port"),
        (_publish("redis"), "redis publishes a port"),
        (lambda c: c["services"]["proxy"]["ports"][0].update(host_ip="0.0.0.0"), "beyond loopback"),
        (lambda c: c["services"]["proxy"]["ports"][0].pop("host_ip"), "beyond loopback"),
        (
            lambda c: c["services"]["proxy"]["ports"][0].update(published="443", target=443),
            "expected 8443",
        ),
        (
            lambda c: c["services"]["proxy"]["ports"].append(
                {"host_ip": "127.0.0.1", "published": "80", "target": 80}
            ),
            "exactly one",
        ),
        (lambda c: c["services"]["proxy"].update(network_mode="host"), "host network"),
        # The proxy itself.
        (lambda c: c["services"]["proxy"].update(image="caddy:latest"), ":latest"),
        (lambda c: c["services"]["proxy"].update(image="caddy:2"), "not pinned"),
        (
            lambda c: c["services"]["proxy"]["volumes"][0].update(
                source="/x/infra/proxy/Caddyfile"
            ),
            "Caddyfile.local",
        ),
        (lambda c: c["services"]["proxy"]["volumes"][0].pop("read_only"), "read-only"),
        (
            lambda c: c["services"]["proxy"].update(environment={"RINAVI_SITE_ADDRESS": "x"}),
            "environment",
        ),
        (lambda c: c["services"]["proxy"].update(depends_on={}), "does not wait"),
        # Posture and pinned origin.
        (
            lambda c: c["services"]["backend"]["environment"].update(
                RINAVI_DEV_SIGNIN_ENABLED="true"
            ),
            "DEV_SIGNIN",
        ),
        (
            lambda c: c["services"]["backend"]["environment"].update(RINAVI_COOKIE_SECURE="false"),
            "COOKIE",
        ),
        (
            lambda c: c["services"]["backend"]["environment"].update(
                RINAVI_WEBAUTHN_ORIGIN="https://pilot.example.in"
            ),
            "WEBAUTHN_ORIGIN",
        ),
        (
            lambda c: c["services"]["backend"]["environment"].update(
                RINAVI_TRUST_PROXY_HEADERS="false"
            ),
            "TRUST_PROXY_HEADERS",
        ),
        (
            lambda c: c["services"]["web"]["build"]["args"].update(
                NEXT_PUBLIC_API_URL="http://localhost:8000"
            ),
            "NEXT_PUBLIC_API_URL",
        ),
        (lambda c: c["services"].update(extra={}), "unexpected services"),
        (lambda c: c.update(name="rinavi"), "project name"),
    ],
)
def test_drift_is_caught(script, baseline, mutate, expect) -> None:
    problems = script.check(_mutated(baseline, mutate))

    assert any(expect in problem for problem in problems), problems


def test_the_example_must_agree_with_the_overlay(script, tmp_path, monkeypatch) -> None:
    wrong = tmp_path / ".env.local-https.example"
    wrong.write_text(
        script.EXAMPLE.read_text().replace(
            "RINAVI_WEBAUTHN_RP_ID=rinavi.localhost", "RINAVI_WEBAUTHN_RP_ID=pilot.example.in"
        )
    )
    monkeypatch.setattr(script, "EXAMPLE", wrong)

    assert any("RINAVI_WEBAUTHN_RP_ID" in p for p in script.check_example_and_ignores())


def test_the_example_must_not_hold_a_secret(script, tmp_path, monkeypatch) -> None:
    filled = tmp_path / ".env.local-https.example"
    filled.write_text(
        script.EXAMPLE.read_text().replace("POSTGRES_PASSWORD=\n", "POSTGRES_PASSWORD=abc\n")
    )
    monkeypatch.setattr(script, "EXAMPLE", filled)

    assert any("POSTGRES_PASSWORD" in p for p in script.check_example_and_ignores())


@pytest.mark.parametrize("where", ["workflow", "demo"])
def test_the_stack_cannot_be_started_from_the_repo(script, tmp_path, where) -> None:
    compose_dir = tmp_path / "infra" / "compose"
    compose_dir.mkdir(parents=True)
    demo = compose_dir / "compose.yaml"
    demo.write_text("services: {}\n")
    if where == "workflow":
        workflows = tmp_path / ".github" / "workflows"
        workflows.mkdir(parents=True)
        (workflows / "ci.yml").write_text(
            "run: docker compose -f compose.pilot.yaml -f compose.local-https.yaml up -d\n"
        )
    else:
        demo.write_text("include:\n  - compose.local-https.yaml\n")

    assert script.check_nothing_starts_it(tmp_path), where


def test_a_workflow_that_only_resolves_the_overlay_is_allowed(script, tmp_path) -> None:
    workflows = tmp_path / ".github" / "workflows"
    workflows.mkdir(parents=True)
    (workflows / "ci.yml").write_text(
        "run: docker compose -f compose.pilot.yaml -f compose.local-https.yaml config --quiet\n"
    )

    assert script.check_nothing_starts_it(tmp_path) == []
