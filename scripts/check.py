#!/usr/bin/env python3
"""The local gate: CI's backend, backend-postgres, web and bot jobs, in order.

The step list lives here and nowhere else. scripts/check.sh and
scripts/check.ps1 are thin entry points, so the two shells cannot drift from
.github/workflows/ci.yml or from each other.

Not mirrored on purpose: the docker job (image builds, compose validation, the
uid/entrypoint contract) and the e2e job (the Playwright journeys). Both need a
working Docker daemon and minutes rather than seconds:

    docker compose -f infra/compose/compose.yaml up --build -d --wait
    cd apps/web && npm run test:e2e

The backend-postgres half needs Docker; without a daemon it prints a skip and
carries on, because a run without it is still evidence about the other jobs -
but the last line then names what was skipped instead of saying "All checks
passed", and '--require-docker' turns that skip into a failure for anyone who
wants the gate to mean what CI means.

This does not build the environment. It audits, lints, typechecks and tests
what is already installed, as CI does once its install steps have run; a stale
venv or node_modules is audited as-is. Run scripts/bootstrap.sh and 'npm ci'
first, or expect drift that is really an old install.

Usage: scripts/check.sh (bash) or scripts/check.ps1 (Windows) - both forward
arguments, so '--dry-run' prints the steps without running them.
"""

from __future__ import annotations

import os
import shutil
import socket
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BACKEND = ROOT / "backend"
WEB = ROOT / "apps" / "web"
BOT = ROOT / "apps" / "bot"

DB_IMAGE = "postgres:16"
DB_USER = "rinavi"
DB_PASSWORD = "rinavi"
DB_NAME = "rinavi_test"
DB_TIMEOUT_S = 90


def fail(message: str) -> None:
    print(f"\ncheck: {message}", file=sys.stderr)
    raise SystemExit(1)


def run(argv: list[str], cwd: Path, env: dict[str, str] | None = None, dry: bool = False) -> None:
    print(f"$ {' '.join(str(a) for a in argv)}")
    if dry:
        return
    merged = {**os.environ, **(env or {})}
    subprocess.run([str(a) for a in argv], cwd=cwd, env=merged, check=True)


def venv_python() -> Path:
    for rel in ("Scripts/python.exe", "bin/python"):
        candidate = BACKEND / ".venv" / rel
        if candidate.exists():
            return candidate
    fail("backend/.venv is missing - run scripts/bootstrap.sh first")
    raise AssertionError("unreachable")


def tool(name: str) -> str:
    found = shutil.which(name)
    if not found:
        fail(
            f"{name} was not found on PATH - see the README's requirements"
        )
    return found


def docker(
    *args: str, check: bool = True, env: dict[str, str] | None = None
) -> subprocess.CompletedProcess[str]:
    """Run docker with captured output, and report the reason it failed."""
    proc = subprocess.run(["docker", *args], capture_output=True, text=True, env=env)
    if check and proc.returncode != 0:
        lines = (proc.stderr or proc.stdout or "").strip().splitlines()
        why = lines[-1] if lines else f"exit {proc.returncode}"
        fail(f"docker {' '.join(args)}: {why}")
    return proc


def docker_state() -> tuple[bool, str]:
    if not shutil.which("docker"):
        return False, "docker was not found on PATH"
    probe = docker("info", "--format", "{{.ServerVersion}}", check=False)
    if probe.returncode != 0:
        return False, "the Docker daemon is not running"
    return True, ""


def postgres_run_args(name: str) -> list[str]:
    # 'POSTGRES_PASSWORD' with no '=value' takes the value from the client
    # environment, so the fixture password never appears in a command line -
    # printed dry runs included.
    return [
        "run",
        "-d",
        "--rm",
        "--name",
        name,
        "-e",
        f"POSTGRES_USER={DB_USER}",
        "-e",
        "POSTGRES_PASSWORD",
        "-e",
        f"POSTGRES_DB={DB_NAME}",
        # A random loopback port, so a demo stack on 5432 is untouched.
        "-p",
        "127.0.0.1::5432",
        DB_IMAGE,
    ]


def start_postgres() -> tuple[str, int]:
    name = f"rinavi-check-db-{os.getpid()}"
    docker(
        *postgres_run_args(name),
        env={**os.environ, "POSTGRES_PASSWORD": DB_PASSWORD},
    )
    # The container exists from here on, so every failure below has to remove
    # it: a leftover container holds its port and its data for the next run.
    try:
        published = docker("port", name, "5432/tcp").stdout.strip()
        port = int(published.rsplit(":", 1)[1])
    except SystemExit:
        docker("rm", "-f", name, check=False)
        raise
    except (IndexError, ValueError):
        docker("rm", "-f", name, check=False)
        fail(f"could not read the published port from {published!r}")
    return name, port


def wait_for_postgres(port: int) -> None:
    deadline = time.monotonic() + DB_TIMEOUT_S
    while time.monotonic() < deadline:
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=1):
                return
        except OSError:
            time.sleep(0.5)
    fail(f"PostgreSQL did not accept connections on 127.0.0.1:{port} within {DB_TIMEOUT_S}s")


def postgres_url(port: int) -> str:
    return f"postgresql+asyncpg://{DB_USER}:{DB_PASSWORD}@127.0.0.1:{port}/{DB_NAME}"


def summarize(dry: bool, skipped: list[str], require_docker: bool) -> None:
    """The last line has to be true: a skipped section is not a passed one."""
    print()
    if dry:
        print("Dry run: nothing was executed.")
        return
    if skipped:
        print(f"Checks passed, except: {'; '.join(skipped)} - not run, not passed.")
        if require_docker:
            fail("--require-docker was passed and the Docker sections did not run")
        print("Re-run with Docker up before trusting this for a merge.")
        return
    print("All checks passed.")


def main(argv: list[str]) -> int:
    dry = "--dry-run" in argv
    require_docker = "--require-docker" in argv
    py = venv_python()
    npm = tool("npm")
    npx = tool("npx")
    node = tool("node")
    skipped: list[str] = []

    print("== backend ==")
    # CI job: backend
    run([py, "-m", "pip_audit", "--skip-editable"], BACKEND, dry=dry)
    run([py, "-m", "ruff", "check", "app", "tests"], BACKEND, dry=dry)
    run([py, "-m", "pyright"], BACKEND, dry=dry)
    # Same floor as the CI job: coverage is part of the test step, not a report
    # someone reads afterwards.
    run(
        [
            py,
            "-m",
            "pytest",
            "-q",
            "--cov=app",
            "--cov-report=term-missing",
            "--cov-fail-under=95",
        ],
        BACKEND,
        dry=dry,
    )

    print()
    print("== backend-postgres ==")
    # CI job: backend-postgres. CI runs the suite a second time against
    # PostgreSQL, and that is the run this section exists for: SQLite passing
    # while Postgres fails is exactly the drift it catches.
    if dry:
        name = f"rinavi-check-db-{os.getpid()}"
        print(f"$ docker {' '.join(postgres_run_args(name))}")
    else:
        ok, why = docker_state()
        if not ok:
            print(f"SKIP  {why}; CI runs this job on every PR.")
            print("      Start Docker and re-run. This is not a pass, and the last line says so.")
            skipped.append(f"backend-postgres ({why})")
        else:
            name, port = start_postgres()
            try:
                wait_for_postgres(port)
                url = postgres_url(port)
                # Loopback, database and user only: the password is a fixture and
                # has no business in a log that outlives the run.
                print(f"  -> 127.0.0.1:{port}/{DB_NAME} as {DB_USER}")
                # Same split as CI: the suite only honors RINAVI_TEST_DATABASE_URL,
                # so it cannot silently fall back to SQLite; Alembic takes
                # RINAVI_DATABASE_URL.
                env = {"RINAVI_ENVIRONMENT": "test", "RINAVI_TEST_DATABASE_URL": url}
                run(
                    [py, "-m", "alembic", "upgrade", "head"],
                    BACKEND,
                    env={**env, "RINAVI_DATABASE_URL": url},
                )
                # Before the suite: it rebuilds every table from metadata, so a
                # check afterwards would compare metadata against itself.
                run(
                    [py, "-m", "alembic", "check"], BACKEND, env={**env, "RINAVI_DATABASE_URL": url}
                )
                # Same as CI's "Migration round trip": the newest migration's
                # downgrade and upgrade on Postgres, where batch mode takes a
                # different path than on SQLite. Not the full chain to base: the
                # Aadhaar cleanup migration is irreversible by design.
                migrate_env = {**env, "RINAVI_DATABASE_URL": url}
                run([py, "-m", "alembic", "downgrade", "-1"], BACKEND, env=migrate_env)
                run([py, "-m", "alembic", "upgrade", "head"], BACKEND, env=migrate_env)
                run([py, "-m", "alembic", "check"], BACKEND, env=migrate_env)
                run([py, "-m", "pytest", "-q"], BACKEND, env=env)
            finally:
                subprocess.run(["docker", "rm", "-f", name], capture_output=True, check=False)

    print()
    print("== web ==")
    # CI job: web
    run([node, ROOT / "scripts" / "check_demo_sync.mjs"], ROOT, dry=dry)
    run([py, ROOT / "scripts" / "check_doc_links.py"], ROOT, dry=dry)
    run([npm, "audit", "--omit=dev"], WEB, dry=dry)
    run([npm, "run", "lint"], WEB, dry=dry)
    run([npx, "next", "typegen"], WEB, dry=dry)
    run([npx, "tsc", "--noEmit"], WEB, dry=dry)
    run([npm, "run", "test", "--", "--run", "--coverage"], WEB, dry=dry)
    run([npm, "run", "build"], WEB, dry=dry)

    print()
    print("== bot ==")
    # CI job: bot
    run([npm, "audit", "--omit=dev"], BOT, dry=dry)
    run([npm, "run", "lint"], BOT, dry=dry)
    run([npm, "run", "typecheck"], BOT, dry=dry)
    run([npm, "test"], BOT, dry=dry)
    run([npm, "run", "build"], BOT, dry=dry)
    run([npm, "run", "bot", "--", "status", "--fixture"], BOT, dry=dry)

    print()
    print("Not run here: the docker and e2e CI jobs - see the header of scripts/check.py.")
    summarize(dry, skipped, require_docker)
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main(sys.argv[1:]))
    except subprocess.CalledProcessError as exc:
        cmd = " ".join(str(a) for a in exc.cmd) if isinstance(exc.cmd, list) else str(exc.cmd)
        print(f"\ncheck: step failed with exit {exc.returncode}: {cmd}", file=sys.stderr)
        raise SystemExit(exc.returncode or 1) from None
    except KeyboardInterrupt:
        raise SystemExit(130) from None
