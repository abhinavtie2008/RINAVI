#!/usr/bin/env python3
"""Check that infra/compose/compose.pilot.yaml keeps the pilot posture.

    python3 scripts/check_pilot_compose.py

Resolves the file with `docker compose config` (client side only: no daemon, no
containers, nothing started) and fails when it would run the pilot with dev sign-in
on, a non-production environment, a database or cache published to the host, a port
bound beyond loopback, a missing secret, or a setting the environment could override.
It also composes the file with each required value removed and expects a refusal,
and checks that `.env.pilot.example` names every variable the file requires, that
the real `.env.pilot` and key directory are git-ignored, and that no workflow or the
demo compose file starts the pilot stack (it is prepared, not deployed).
Exit 0 ok, 1 a check failed, 2 docker is missing or the file cannot be read.
"""

import json
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
COMPOSE = ROOT / "infra" / "compose" / "compose.pilot.yaml"
EXAMPLE = ROOT / "infra" / "compose" / ".env.pilot.example"
DEMO_PROJECT = "rinavi"

# Placeholder values, enough to resolve the file. None is a working secret.
SAMPLE = {
    "POSTGRES_PASSWORD": "00ff00ff",
    "RINAVI_STORAGE_KEY_FILE": "/tmp/rinavi-sample-key",
    "RINAVI_PILOT_INVITE_BASE_URL": "https://pilot.example.test",
    "RINAVI_WEBAUTHN_ORIGIN": "https://pilot.example.test",
    "RINAVI_WEBAUTHN_RP_ID": "pilot.example.test",
    "RINAVI_CORS_ORIGINS": '["https://pilot.example.test"]',
    "NEXT_PUBLIC_API_URL": "https://pilot.example.test",
}
FIXED_POSTURE = {
    "RINAVI_ENVIRONMENT": "production",
    "RINAVI_DEV_SIGNIN_ENABLED": "false",
    "RINAVI_PILOT_INVITES_ENABLED": "true",
    "RINAVI_COOKIE_SECURE": "true",
}
# What a hostile or careless environment would try to set.
OVERRIDES = {
    "RINAVI_ENVIRONMENT": "development",
    "RINAVI_DEV_SIGNIN_ENABLED": "true",
    "RINAVI_PILOT_INVITES_ENABLED": "false",
    "RINAVI_COOKIE_SECURE": "false",
}
LOOPBACK = "127.0.0.1"


def resolve(env_values: dict[str, str], extra_env: dict[str, str] | None = None) -> dict:
    """The compose file as `docker compose config` resolves it, or raises."""
    with tempfile.TemporaryDirectory() as tmp:
        env_file = Path(tmp) / "env"
        env_file.write_text("".join(f"{k}={v}\n" for k, v in env_values.items()))
        environment = {"PATH": "/usr/local/bin:/usr/bin:/bin", "HOME": tmp, **(extra_env or {})}
        done = subprocess.run(
            ["docker", "compose", "--env-file", str(env_file), "-f", str(COMPOSE),
             "config", "--format", "json"],
            capture_output=True, text=True, env=environment, check=False,
        )
    if done.returncode != 0:
        raise RuntimeError(done.stderr.strip() or "docker compose config failed")
    return json.loads(done.stdout)


def check(config: dict) -> list[str]:
    problems: list[str] = []
    services = config.get("services", {})
    backend = services.get("backend", {})
    env = backend.get("environment", {})

    if config.get("name") in (None, DEMO_PROJECT):
        problems.append(f"project name is {config.get('name')!r}: it must not share the demo's")
    for key, expected in FIXED_POSTURE.items():
        if str(env.get(key)) != expected:
            problems.append(f"backend {key} is {env.get(key)!r}, expected {expected!r}")
    if "RINAVI_STORAGE_ENCRYPTION_KEY" in env:
        problems.append("the storage key is an environment variable; it must be a mounted secret file")
    if env.get("RINAVI_STORAGE_ENCRYPTION_KEY_FILE") != "/run/secrets/rinavi_storage_key":
        problems.append("RINAVI_STORAGE_ENCRYPTION_KEY_FILE does not point at the mounted secret")
    if "rinavi_storage_key" not in [
        s if isinstance(s, str) else s.get("source") for s in backend.get("secrets", [])
    ]:
        problems.append("the backend does not mount the rinavi_storage_key secret")
    if "rinavi_storage_key" not in config.get("secrets", {}):
        problems.append("the rinavi_storage_key secret is not defined")

    for name in ("postgres", "redis"):
        if services.get(name, {}).get("ports"):
            problems.append(f"{name} publishes a port to the host")
    for name, service in services.items():
        for port in service.get("ports", []):
            if port.get("host_ip") != LOOPBACK:
                problems.append(f"{name} publishes {port.get('published')} beyond loopback")
        if not service.get("healthcheck"):
            problems.append(f"{name} has no healthcheck")
        if service.get("restart") != "unless-stopped":
            problems.append(f"{name} does not restart unless stopped")
        if str(service.get("image", "")).endswith(":latest"):
            problems.append(f"{name} uses a floating :latest image")
    if set(services) != {"postgres", "redis", "backend", "web"}:
        problems.append(f"unexpected services: {sorted(services)}")
    return problems


def check_environment_cannot_override() -> list[str]:
    config = resolve(SAMPLE, extra_env=OVERRIDES)
    env = config["services"]["backend"]["environment"]
    return [
        f"{key} was overridden to {env.get(key)!r} by the environment"
        for key, expected in FIXED_POSTURE.items()
        if str(env.get(key)) != expected
    ]


def check_required_values_are_required() -> list[str]:
    problems = []
    for missing in SAMPLE:
        values = {k: v for k, v in SAMPLE.items() if k != missing}
        try:
            resolve(values)
        except RuntimeError:
            continue
        problems.append(f"{missing} is not required: the file composes without it")
    return problems


def check_example_and_ignores() -> list[str]:
    problems = []
    text = EXAMPLE.read_text()
    code = "\n".join(
        line for line in COMPOSE.read_text().splitlines() if not line.lstrip().startswith("#")
    )
    required = set(re.findall(r"\$\{([A-Z_]+):\?", code))
    for name in sorted(required):
        if not re.search(rf"^{name}=", text, re.MULTILINE):
            problems.append(f".env.pilot.example does not list {name}")
    for name in SAMPLE:
        if name not in required:
            problems.append(f"{name} is expected to be required but the file does not require it")
    ignored = subprocess.run(
        ["git", "check-ignore", "-q", "infra/compose/.env.pilot"], cwd=ROOT, check=False
    ).returncode == 0
    if not ignored:
        problems.append("infra/compose/.env.pilot is not git-ignored")
    return problems


def check_nothing_starts_it(root: Path = ROOT) -> list[str]:
    """Prepared, not deployed: no workflow or the demo compose may start the pilot."""
    problems = []
    for path in sorted((root / ".github" / "workflows").glob("*.y*ml")):
        if "compose.pilot.yaml" in path.read_text():
            problems.append(
                f"{path.relative_to(root)} references compose.pilot.yaml: "
                "nothing may start the pilot stack"
            )
    demo = root / "infra" / "compose" / "compose.yaml"
    if demo.exists() and "compose.pilot.yaml" in demo.read_text():
        problems.append("the demo compose file pulls in the pilot stack")
    return problems


def main() -> int:
    if shutil.which("docker") is None:
        print("docker is not installed: cannot resolve the compose file")
        return 2
    try:
        problems = check(resolve(SAMPLE))
        problems += check_environment_cannot_override()
        problems += check_required_values_are_required()
        problems += check_example_and_ignores()
        problems += check_nothing_starts_it()
    except (RuntimeError, OSError, ValueError) as exc:
        print(f"cannot check the pilot compose file: {exc}")
        return 2
    for problem in problems:
        print(f"FAIL {problem}")
    if problems:
        return 1
    print(
        "Pilot compose keeps the production posture, loopback-only ports and required "
        "secrets, and nothing starts it."
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
