#!/usr/bin/env python3
"""Check that the local-only HTTPS overlay stays local-only and keeps the pilot posture.

    python3 scripts/check_local_https.py

Resolves `infra/compose/compose.pilot.yaml` + `compose.local-https.yaml` with
`docker compose config` (client side only: no daemon, no containers, nothing started)
and fails when the stack would publish anything but `127.0.0.1:8443` on the proxy,
publish the backend, web, database or cache ports at all, bind beyond loopback, use a
floating image, mount the wrong Caddyfile, let the environment change the pinned
origin, lose the fixed production posture, or trust proxy headers while something
other than the proxy can reach the backend. It also checks that
`.env.local-https.example` agrees with the overlay and that the real
`.env.local-https` is git-ignored, and that no workflow or the demo compose starts
the stack (it is prepared, not deployed).
Exit 0 ok, 1 a check failed, 2 docker is missing or a file cannot be read.
"""

import importlib.util
import json
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
COMPOSE_DIR = ROOT / "infra" / "compose"
BASE = COMPOSE_DIR / "compose.pilot.yaml"
OVERLAY = COMPOSE_DIR / "compose.local-https.yaml"
EXAMPLE = COMPOSE_DIR / ".env.local-https.example"
IGNORED = "infra/compose/.env.local-https"

ORIGIN = "https://rinavi.localhost:8443"
PINNED = {
    "RINAVI_PILOT_INVITE_BASE_URL": ORIGIN,
    "RINAVI_WEBAUTHN_ORIGIN": ORIGIN,
    "RINAVI_WEBAUTHN_RP_ID": "rinavi.localhost",
    "RINAVI_CORS_ORIGINS": f'["{ORIGIN}"]',
}
SECRETS = {
    "POSTGRES_PASSWORD": "00ff00ff",
    "RINAVI_STORAGE_KEY_FILE": "/tmp/rinavi-sample-key",
}
# What a hostile or careless environment would try to set.
HOSTILE = {
    "RINAVI_PILOT_INVITE_BASE_URL": "https://evil.example.test",
    "RINAVI_WEBAUTHN_ORIGIN": "https://evil.example.test",
    "RINAVI_WEBAUTHN_RP_ID": "evil.example.test",
    "RINAVI_CORS_ORIGINS": '["https://evil.example.test"]',
    "NEXT_PUBLIC_API_URL": "https://evil.example.test",
    "RINAVI_TRUST_PROXY_HEADERS": "false",
    "RINAVI_ENVIRONMENT": "development",
    "RINAVI_DEV_SIGNIN_ENABLED": "true",
    "RINAVI_COOKIE_SECURE": "false",
}
LOOPBACK = "127.0.0.1"
PROXY_PORT = "8443"


def _pilot_checker():
    spec = importlib.util.spec_from_file_location(
        "check_pilot_compose", ROOT / "scripts" / "check_pilot_compose.py"
    )
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def example_values() -> dict[str, str]:
    values = {}
    for line in EXAMPLE.read_text().splitlines():
        if line.strip() and not line.lstrip().startswith("#") and "=" in line:
            name, _, value = line.partition("=")
            values[name.strip()] = value.strip()
    return values


def resolve(env_values: dict[str, str], extra_env: dict[str, str] | None = None) -> dict:
    """The two files as `docker compose config` merges them, or raises."""
    with tempfile.TemporaryDirectory() as tmp:
        env_file = Path(tmp) / "env"
        env_file.write_text("".join(f"{k}={v}\n" for k, v in env_values.items()))
        environment = {"PATH": "/usr/local/bin:/usr/bin:/bin", "HOME": tmp, **(extra_env or {})}
        done = subprocess.run(
            [
                "docker",
                "compose",
                "--env-file",
                str(env_file),
                "-f",
                str(BASE),
                "-f",
                str(OVERLAY),
                "config",
                "--format",
                "json",
            ],
            capture_output=True,
            text=True,
            env=environment,
            check=False,
        )
    if done.returncode != 0:
        raise RuntimeError(done.stderr.strip() or "docker compose config failed")
    return json.loads(done.stdout)


def sample_env() -> dict[str, str]:
    """The example file with the two secrets filled in with placeholders."""
    return {**example_values(), **SECRETS}


def check(config: dict) -> list[str]:
    problems: list[str] = []
    services = config.get("services", {})
    if set(services) != {"postgres", "redis", "backend", "web", "proxy"}:
        problems.append(f"unexpected services: {sorted(services)}")
    if config.get("name") in (None, "rinavi"):
        problems.append(f"project name is {config.get('name')!r}: it must not share the demo's")

    # Exactly one published port, on loopback, on the proxy.
    for name, service in services.items():
        ports = service.get("ports", [])
        if name != "proxy":
            if ports:
                problems.append(f"{name} publishes a port: the proxy must be the only way in")
            continue
        if len(ports) != 1:
            problems.append(f"proxy publishes {len(ports)} ports, expected exactly one")
        for port in ports:
            if port.get("host_ip") != LOOPBACK:
                problems.append(f"proxy publishes {port.get('published')} beyond loopback")
            if str(port.get("published")) != PROXY_PORT or port.get("target") != int(PROXY_PORT):
                problems.append(
                    f"proxy publishes {port.get('published')}:{port.get('target')}, "
                    f"expected {PROXY_PORT}:{PROXY_PORT}"
                )
    for name, service in services.items():
        if str(service.get("image", "")).endswith(":latest"):
            problems.append(f"{name} uses a floating :latest image")
        if service.get("network_mode") == "host":
            problems.append(f"{name} uses the host network")

    proxy = services.get("proxy", {})
    image = str(proxy.get("image", ""))
    if not re.fullmatch(r"caddy:\d+\.\d+(\.\d+)?", image):
        problems.append(f"proxy image {image!r} is not pinned to a Caddy minor version")
    mounts = {v.get("target"): v for v in proxy.get("volumes", [])}
    caddyfile = mounts.get("/etc/caddy/Caddyfile", {})
    if not str(caddyfile.get("source", "")).endswith("infra/proxy/Caddyfile.local"):
        problems.append("the proxy does not mount infra/proxy/Caddyfile.local")
    if not caddyfile.get("read_only"):
        problems.append("the proxy Caddyfile is not mounted read-only")
    if proxy.get("environment"):
        problems.append("the proxy takes environment variables: its config has none")
    for dependency in ("backend", "web"):
        if proxy.get("depends_on", {}).get(dependency, {}).get("condition") != "service_healthy":
            problems.append(f"the proxy does not wait for {dependency} to be healthy")

    backend = services.get("backend", {}).get("environment", {})
    for key, expected in {**_pilot_checker().FIXED_POSTURE, **PINNED}.items():
        if str(backend.get(key)) != expected:
            problems.append(f"backend {key} is {backend.get(key)!r}, expected {expected!r}")
    # Trusting X-Forwarded-For is only safe while the proxy is the sole way in.
    if str(backend.get("RINAVI_TRUST_PROXY_HEADERS")) != "true":
        problems.append("RINAVI_TRUST_PROXY_HEADERS is not true behind the proxy")
    web_args = services.get("web", {}).get("build", {}).get("args", {})
    if web_args.get("NEXT_PUBLIC_API_URL") != ORIGIN:
        problems.append(f"web NEXT_PUBLIC_API_URL is {web_args.get('NEXT_PUBLIC_API_URL')!r}")
    return problems


def check_environment_cannot_override() -> list[str]:
    config = resolve(sample_env(), extra_env=HOSTILE)
    problems = []
    backend = config["services"]["backend"]["environment"]
    for key, expected in {
        **_pilot_checker().FIXED_POSTURE,
        **PINNED,
        "RINAVI_TRUST_PROXY_HEADERS": "true",
    }.items():
        if str(backend.get(key)) != expected:
            problems.append(f"{key} was overridden to {backend.get(key)!r} by the environment")
    args = config["services"]["web"]["build"]["args"]
    if args.get("NEXT_PUBLIC_API_URL") != ORIGIN:
        problems.append("NEXT_PUBLIC_API_URL was overridden by the environment")
    return problems


def check_example_and_ignores() -> list[str]:
    problems = []
    values = example_values()
    for key, expected in {**PINNED, "NEXT_PUBLIC_API_URL": ORIGIN}.items():
        if values.get(key) != expected:
            problems.append(
                f".env.local-https.example sets {key} to {values.get(key)!r}, expected {expected!r}"
            )
    for key in SECRETS:
        if values.get(key, None) != "":
            problems.append(f".env.local-https.example must leave {key} empty, not hold a value")
    code = "\n".join(
        line for line in BASE.read_text().splitlines() if not line.lstrip().startswith("#")
    )
    for name in sorted(set(re.findall(r"\$\{([A-Z_]+):\?", code))):
        if name not in values:
            problems.append(f".env.local-https.example does not list {name}")
    ignored = (
        subprocess.run(["git", "check-ignore", "-q", IGNORED], cwd=ROOT, check=False).returncode
        == 0
    )
    if not ignored:
        problems.append(f"{IGNORED} is not git-ignored")
    return problems


def check_nothing_starts_it(root: Path = ROOT) -> list[str]:
    """Prepared, not deployed: CI may resolve the overlay, never start it."""
    problems = []
    for path in sorted((root / ".github" / "workflows").glob("*.y*ml")):
        for number, line in enumerate(path.read_text().splitlines(), 1):
            if "compose.local-https.yaml" not in line:
                continue
            words = line.split()
            if "config" not in words or "up" in words or "run" in words:
                problems.append(
                    f"{path.relative_to(root)}:{number} uses compose.local-https.yaml "
                    "outside a config check: nothing may start the stack"
                )
    demo = root / "infra" / "compose" / "compose.yaml"
    if demo.exists() and "compose.local-https.yaml" in demo.read_text():
        problems.append("the demo compose file pulls in the local HTTPS overlay")
    return problems


def main() -> int:
    if shutil.which("docker") is None:
        print("docker is not installed: cannot resolve the compose files")
        return 2
    try:
        problems = check(resolve(sample_env()))
        problems += check_environment_cannot_override()
        problems += check_example_and_ignores()
        problems += check_nothing_starts_it()
    except (RuntimeError, OSError, ValueError, KeyError) as exc:
        print(f"cannot check the local HTTPS overlay: {exc}")
        return 2
    for problem in problems:
        print(f"FAIL {problem}")
    if problems:
        return 1
    print(
        "Local HTTPS overlay publishes only 127.0.0.1:8443, keeps the production posture "
        "and the pinned origin, and nothing starts it."
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
