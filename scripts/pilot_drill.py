#!/usr/bin/env python3
"""Rehearse the backup/restore (G7) and the between-session wipe (G6).

One command, on any machine with Docker and Python 3.12+; no other dependency.
Everything runs in throwaway containers on a private Docker network, with
synthetic data, and is removed at the end (pass --keep to inspect it).

    python scripts/pilot_drill.py
    python scripts/pilot_drill.py --out-dir ./drill-2026-12-06 --skip-build

What it does, in order:

  1. Build the real backend image and start PostgreSQL 16 plus the API with
     encrypted blobs (a freshly generated key in a key file).
  2. Seed two synthetic participants through the public API: one to keep, one
     to wipe. Record the sha256 of each uploaded document and check on disk
     that the blobs are ciphertext, not plaintext.
  3. Back up under one cut: stop the API, then `pg_dump -Fc`, a tar of the vault
     volume and a copy of the key file. Record sizes and sha256 of all three.
  4. Destroy the source stack, its volumes and the original key file.
  5. Restore from the backup directory alone: a new database, a new empty vault
     volume and the restored key. Compare row counts, authenticate with the
     pre-backup session cookie, and read the kept document back byte-for-byte.
     A control run with a different key must NOT read it.
  6. Wipe the throwaway participant with scripts/wipe_session.py, read it back
     with scripts/verify_wipe.py, and check the kept participant is untouched.

The two record files the preflight looks for are written only if every check
passed: `g7-backup-restore-record.md` (RINAVI_BACKUP_DRILL_FILE) and
`g6-wipe-record.md` (RINAVI_WIPE_RECORD_FILE). On any failure it writes
`drill-FAILED.md` instead and exits 1, so a failed rehearsal cannot clear a gate.
Exit 3 means the records were written (or the failure was reported) but the
throwaway containers, volumes or network could not all be removed; the last
lines name them.

It proves the procedure on a throwaway local stack (ADR-0004 rung 1). It does not
prove anything about a hosted pilot's disk, network or key custody, and the timings
come from a dataset of a few kilobytes. The records say so.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import http.cookiejar
import json
import os
import platform
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime
from email.parser import BytesParser
from email.policy import default as email_policy
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
API = "/api/v1"
IMAGE_TAG = "rinavi-backend-drill"
POSTGRES_IMAGE = "postgres:16"
BLOB_MAGIC = b"RINAVI-BLOB-1\x00"
KEPT_LABEL = "P98"
WIPED_LABEL = "P99"

# Every table the backup must carry; the counts are compared table by table.
TABLES = (
    "users",
    "sessions",
    "credentials",
    "consent_records",
    "documents",
    "extracted_fields",
    "profile_values",
    "application_drafts",
    "application_cases",
    "case_events",
    "audit_events",
    "pilot_invites",
    "alembic_version",
)


class DrillError(RuntimeError):
    """A check failed; the message says which one and what was seen."""


# --------------------------------------------------------------------------
# Pure helpers (unit-tested in backend/tests/unit/test_pilot_drill.py)
# --------------------------------------------------------------------------


def new_key_b64() -> str:
    """A fresh 32-byte blob key in the encoding the app's key file expects."""
    return base64.b64encode(os.urandom(32)).decode("ascii")


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def diff_counts(source: dict[str, int], restored: dict[str, int]) -> list[str]:
    """Names every table whose count differs, or that is missing on one side."""
    problems: list[str] = []
    for table in sorted(set(source) | set(restored)):
        before = source.get(table)
        after = restored.get(table)
        if before != after:
            problems.append(f"{table}: source={before} restored={after}")
    return problems


def parse_blob_report(output: str) -> tuple[int, bool, bool]:
    """Parse '<files> <all start with magic> <marker absent>' from the probe."""
    parts = output.strip().split()
    if len(parts) != 3:
        raise DrillError(f"unexpected blob probe output: {output!r}")
    return int(parts[0]), parts[1] == "True", parts[2] == "True"


def build_multipart(
    field_name: str, filename: str, content: bytes, content_type: str
) -> tuple[bytes, str]:
    """A multipart/form-data body with one file part, and its Content-Type."""
    boundary = "drill" + uuid.uuid4().hex
    head = (
        f"--{boundary}\r\n"
        f'Content-Disposition: form-data; name="{field_name}"; filename="{filename}"\r\n'
        f"Content-Type: {content_type}\r\n\r\n"
    ).encode()
    tail = f"\r\n--{boundary}--\r\n".encode()
    return head + content + tail, f"multipart/form-data; boundary={boundary}"


def parse_multipart(body: bytes, content_type: str) -> list[tuple[str, bytes]]:
    """Inverse of build_multipart, for the tests: (filename, bytes) per part."""
    raw = f"Content-Type: {content_type}\r\n\r\n".encode() + body
    message = BytesParser(policy=email_policy).parsebytes(raw)
    parts: list[tuple[str, bytes]] = []
    for part in message.iter_parts():
        payload = part.get_payload(decode=True)
        parts.append((part.get_filename() or "", payload if payload is not None else b""))
    return parts


@dataclass
class Evidence:
    """Everything the two records are rendered from."""

    date: str
    commit: str
    host: str
    docker_version: str
    postgres_image_id: str
    rung: str
    checks: list[tuple[str, str]] = field(default_factory=list)
    timings_ms: dict[str, int] = field(default_factory=dict)
    sizes: dict[str, int] = field(default_factory=dict)
    hashes: dict[str, str] = field(default_factory=dict)
    # The same document, hashed before the backup and again after the restore.
    document_sha_source: str = ""
    document_sha_restored: str = ""
    source_counts: dict[str, int] = field(default_factory=dict)
    restored_counts: dict[str, int] = field(default_factory=dict)
    control_status: int | None = None
    verify_before: str = ""
    wipe_output: str = ""
    verify_after: str = ""

    def passed(self, name: str, detail: str) -> None:
        self.checks.append((name, detail))
        print(f"PASS  {name}: {detail}")


def _scope_lines(ev: Evidence) -> list[str]:
    return [
        f"- **Date:** {ev.date}",
        f"- **Commit:** {ev.commit}",
        f"- **Host:** {ev.host}; Docker {ev.docker_version}",
        f"- **Target rung (ADR-0004):** {ev.rung}",
        f"- **Images:** `{POSTGRES_IMAGE}` ({ev.postgres_image_id}); backend built from this "
        "commit with `backend/Dockerfile`",
        "- **Data:** synthetic only, two participants, text documents, created through the "
        "public API; the API ran in `development` with dev sign-in on, used only to seed",
        "- **Scope:** a throwaway local stack. It proves the procedure and the "
        "key-plus-vault-plus-dump coverage; it says nothing about a hosted pilot's disk, "
        "network or key custody, and the timings come from a dataset of a few kilobytes.",
    ]


def render_g7_record(ev: Evidence) -> str:
    """The backup and restore record, key included. Written only on success."""
    mismatch = diff_counts(ev.source_counts, ev.restored_counts)
    if mismatch:
        raise DrillError("cannot render a G7 record with count mismatches: " + "; ".join(mismatch))
    if not ev.document_sha_source or ev.document_sha_source != ev.document_sha_restored:
        raise DrillError("cannot render a G7 record without matching document sha256 values")
    lines = [
        "# Backup and restore drill, including the blob key (G7)",
        "",
        "Produced by `scripts/pilot_drill.py`; written only because every check below passed.",
        "",
        *_scope_lines(ev),
        "",
        "## Result",
        "",
        "**PASS.** The database dump, an archive of the encrypted vault and a copy of the "
        "blob key were taken under one cut, the source stack and the original key were "
        "destroyed, and the restore from the backup directory alone read a document back "
        "byte-for-byte. A control run with a different key could not read it, so the key "
        "is what the restore depends on.",
        "",
        "## Checks",
        "",
    ]
    lines += [f"- **{name}:** {detail}" for name, detail in ev.checks]
    lines += [
        "",
        "## What was backed up",
        "",
        "| Artifact | Bytes | sha256 |",
        "| --- | --- | --- |",
    ]
    for name in ("database dump", "vault archive", "key file"):
        lines.append(f"| {name} | {ev.sizes.get(name, 0)} | `{ev.hashes.get(name, '')}` |")
    lines += [
        "",
        "## Document read back after the restore",
        "",
        "| Document | sha256 |",
        "| --- | --- |",
        f"| Source document sha256 (before backup) | `{ev.document_sha_source}` |",
        f"| Restored document sha256 (after restore) | `{ev.document_sha_restored}` |",
    ]
    lines += ["", "## Row counts, source against restored", "", "| Table | Source | Restored |"]
    lines.append("| --- | --- | --- |")
    for table in TABLES:
        lines.append(
            f"| {table} | {ev.source_counts.get(table, '-')} "
            f"| {ev.restored_counts.get(table, '-')} |"
        )
    lines += ["", "## Timings (wall clock)", "", "| Step | ms |", "| --- | --- |"]
    lines += [f"| {name} | {ms} |" for name, ms in ev.timings_ms.items()]
    lines += [
        "",
        f"Control run with a different key: document content request returned "
        f"HTTP {ev.control_status} (anything other than 200 is the expected result).",
        "",
        "## Not covered",
        "",
        "- A hosted pilot's real disk, TLS and tunnel; re-run on the pilot host at "
        "rung 2 once hosting is cleared.",
        "- Realistic data volume: the timings are the order of magnitude of the procedure only.",
        "- Key custody: this proves the key must be backed up and restored with the vault. "
        "Where the operator keeps the key copy, and who can read it, is a separate decision.",
        "",
    ]
    return "\n".join(lines)


def render_g6_record(ev: Evidence) -> str:
    """The wipe rehearsal record with the verification output pasted in."""
    if "verdict: clean" not in ev.verify_after:
        raise DrillError("cannot render a G6 record without a clean verification")
    lines = [
        "# Between-session wipe rehearsal (G6)",
        "",
        "Produced by `scripts/pilot_drill.py`; written only because every check below passed.",
        "",
        *_scope_lines(ev),
        "",
        "## Result",
        "",
        "**PASS.** A throwaway participant with consents, documents and encrypted blobs was "
        "wiped with `scripts/wipe_session.py`; `scripts/verify_wipe.py` then read back "
        "nothing left, and the other participant's data was untouched. The same verification "
        "run before the wipe found the data, so the verifier can see what it is checking for.",
        "",
        "## Verification before the wipe (must show surviving rows)",
        "",
        "```",
        ev.verify_before.strip(),
        "```",
        "",
        "## Wipe output",
        "",
        "```",
        ev.wipe_output.strip(),
        "```",
        "",
        "## Verification after the wipe (the verification command's output)",
        "",
        "```",
        ev.verify_after.strip(),
        "```",
        "",
        "## Checks",
        "",
    ]
    lines += [f"- **{name}:** {detail}" for name, detail in ev.checks]
    lines += [
        "",
        "## Not covered",
        "",
        "- Running the wipe on the pilot host itself; the runbook words G6 as 'on the host', "
        "so the owner decides whether a rehearsal on this machine is accepted.",
        "",
    ]
    return "\n".join(lines)


# --------------------------------------------------------------------------
# Docker plumbing
# --------------------------------------------------------------------------


# A command that has produced nothing for this long is hung, not slow: the
# slowest step on a normal machine is the image build.
DEFAULT_TIMEOUT_S = 600
BUILD_TIMEOUT_S = 1800
CLEANUP_TIMEOUT_S = 60
# Exit status when the drill ran (or failed) and then could not remove its own
# containers, volumes or network: they hold a database dump of synthetic data
# and must not be left behind unnoticed.
EXIT_CLEANUP_INCOMPLETE = 3

def run(
    args: list[str],
    *,
    stdin_path: Path | None = None,
    stdout_path: Path | None = None,
    check: bool = True,
    timeout: float | None = DEFAULT_TIMEOUT_S,
) -> subprocess.CompletedProcess[bytes]:
    """Run a command without a shell. Bytes in and out, so dumps are never mangled.

    Output meant for a file goes to `<name>.part` first and replaces the real
    file only when the command succeeded. Opening the real path for writing
    truncated the previous good backup before the new command had produced a
    byte, so a failed or timed-out dump destroyed the only copy. A command that
    does not finish within `timeout` seconds is killed and reported, so a hung
    docker call cannot hold the drill (and its containers) forever.
    """
    stdin = stdin_path.open("rb") if stdin_path else None
    partial = stdout_path.with_name(stdout_path.name + ".part") if stdout_path else None
    stdout: Any = partial.open("wb") if partial else subprocess.PIPE
    succeeded = False
    try:
        result = subprocess.run(
            args, stdin=stdin, stdout=stdout, stderr=subprocess.PIPE, timeout=timeout
        )
        succeeded = result.returncode == 0
    except subprocess.TimeoutExpired as error:
        raise DrillError(
            f"`{' '.join(args[:4])} ...` did not finish within {timeout:.0f}s and was stopped"
        ) from error
    finally:
        if stdin:
            stdin.close()
        if partial is not None and stdout_path is not None:
            stdout.close()
            if succeeded:
                os.replace(partial, stdout_path)
            else:
                partial.unlink(missing_ok=True)
    if check and result.returncode != 0:
        error_text = result.stderr.decode(errors="replace").strip()[-800:]
        raise DrillError(f"`{' '.join(args[:4])} ...` exited {result.returncode}: {error_text}")
    return result


def docker(*args: str, **kwargs: Any) -> subprocess.CompletedProcess[bytes]:
    return run(["docker", *args], **kwargs)


def remove_docker_object(kind: str, name: str) -> bool:
    """Remove a container, volume or network. True once it no longer exists."""
    remove = {
        "container": ["rm", "-f"],
        "volume": ["volume", "rm", "-f"],
        "network": ["network", "rm"],
    }[kind]
    try:
        docker(*remove, name, check=False, timeout=CLEANUP_TIMEOUT_S)
        probe = docker(kind, "inspect", name, check=False, timeout=CLEANUP_TIMEOUT_S)
    except (DrillError, OSError):
        return False
    return probe.returncode != 0


def text(result: subprocess.CompletedProcess[bytes]) -> str:
    return (result.stdout or b"").decode(errors="replace")


def timed(ev: Evidence, name: str, fn: Any) -> Any:
    started = time.monotonic()
    value = fn()
    ev.timings_ms[name] = int((time.monotonic() - started) * 1000)
    return value


class Participant:
    """One synthetic person talking to one API over a cookie jar (stdlib only)."""

    def __init__(self, base: str) -> None:
        self.base = base
        self.jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(
            urllib.request.ProxyHandler({}),
            urllib.request.HTTPCookieProcessor(self.jar),
        )
        self.user_id = ""
        self.document_id = ""
        self.document_sha = ""
        self.session_cookie = ""

    def _request(
        self,
        method: str,
        path: str,
        *,
        body: bytes | None = None,
        content_type: str | None = None,
        cookie: str | None = None,
    ) -> tuple[int, bytes]:
        request = urllib.request.Request(self.base + API + path, data=body, method=method)
        if content_type:
            request.add_header("Content-Type", content_type)
        if cookie:
            request.add_header("Cookie", f"rinavi_session={cookie}")
        # Docker Desktop's localhost proxy can accept the health request and
        # then refuse the next one for a second or two while the mapping is
        # warmed up. Retry only idempotent reads, and only connection errors;
        # an HTTP error is a real answer.
        deadline = time.monotonic() + 15 if method == "GET" else 0
        while True:
            try:
                with self.opener.open(request, timeout=30) as response:
                    return response.status, response.read()
            except urllib.error.HTTPError as error:
                return error.code, error.read()
            except (urllib.error.URLError, ConnectionError):
                if time.monotonic() >= deadline:
                    raise
                time.sleep(0.5)

    def json(self, method: str, path: str, payload: dict[str, Any] | None = None) -> Any:
        body = json.dumps(payload).encode() if payload is not None else None
        status, data = self._request(
            method, path, body=body, content_type="application/json" if body else None
        )
        if status >= 400:
            raise DrillError(f"{method} {path} returned {status}: {data[:200]!r}")
        return json.loads(data) if data else None

    def sign_in(self, email: str) -> None:
        user = self.json("POST", "/auth/dev-signin", {"email": email})
        self.user_id = user["id"]
        for cookie in self.jar:
            if cookie.name == "rinavi_session" and cookie.value:
                self.session_cookie = cookie.value
        if not self.session_cookie:
            raise DrillError("sign-in returned no session cookie")

    def grant(self, *purposes: str) -> None:
        for purpose in purposes:
            self.json("POST", "/consent/grants", {"purpose": purpose})

    def upload(self, name: str, content: bytes) -> None:
        body, content_type = build_multipart("file", name, content, "text/plain")
        status, data = self._request(
            "POST", "/vault/documents", body=body, content_type=content_type
        )
        if status != 201:
            raise DrillError(f"upload returned {status}: {data[:200]!r}")
        self.document_id = json.loads(data)["id"]
        self.document_sha = sha256_bytes(content)

    def read_document(self, *, cookie: str | None = None) -> tuple[int, bytes]:
        return self._request(
            "GET",
            f"/vault/documents/{self.document_id}/content",
            cookie=cookie or self.session_cookie,
        )

    def whoami(self, cookie: str) -> tuple[int, Any]:
        status, data = self._request("GET", "/auth/me", cookie=cookie)
        return status, (json.loads(data) if status == 200 else None)


class Drill:
    def __init__(self, args: argparse.Namespace) -> None:
        self.args = args
        self.run_id = "rdrill" + uuid.uuid4().hex[:8]
        self.out = Path(args.out_dir).resolve()
        self.backup = self.out / "backup"
        self.keys = self.out / "keys"
        self.network = f"{self.run_id}-net"
        self.containers: list[str] = []
        self.volumes: list[str] = []
        self.marker = "DRILL-" + uuid.uuid4().hex[:12]
        self.ev = Evidence(
            date=datetime.now(UTC).strftime("%Y-%m-%d"),
            commit=self._commit(),
            host=f"{platform.system()} {platform.release()}, Python {platform.python_version()}",
            docker_version="",
            postgres_image_id="",
            rung=args.rung,
        )

    # -- plumbing --------------------------------------------------------

    @staticmethod
    def _commit() -> str:
        try:
            result = run(["git", "-C", str(ROOT), "rev-parse", "--short", "HEAD"], check=False)
            return text(result).strip() or "unknown"
        except OSError:
            return "unknown"

    def start_db(self, name: str) -> None:
        # Registered before the create command: if it times out, Docker may still have made
        # the container, and cleanup has to know its name (removing an absent one is fine).
        self.containers.append(name)
        docker(
            "run", "-d", "--name", name, "--network", self.network,
            "-e", "POSTGRES_USER=rinavi", "-e", "POSTGRES_PASSWORD=rinavi",
            "-e", "POSTGRES_DB=rinavi", POSTGRES_IMAGE,
        )  # fmt: skip
        self._wait(
            lambda: (
                docker(
                    "exec", name, "pg_isready", "-U", "rinavi", "-d", "rinavi", check=False
                ).returncode
                == 0
            ),
            f"{name} to accept connections",
            timeout=90,
        )
        # The image restarts once during init; wait for it to stay up.
        time.sleep(3)
        self._wait(
            lambda: (
                docker(
                    "exec", name, "pg_isready", "-U", "rinavi", "-d", "rinavi", check=False
                ).returncode
                == 0
            ),
            f"{name} to accept connections after init",
            timeout=60,
        )

    def start_api(self, name: str, db: str, vault: str, key_file: Path) -> str:
        if vault not in self.volumes:
            self.volumes.append(vault)  # before the create command, as for containers below
        docker("volume", "create", vault, check=False)
        key_file.chmod(0o644)  # the container user (uid 10001) must be able to read it
        self.containers.append(name)
        docker(
            "run", "-d", "--name", name, "--network", self.network, "-p", "127.0.0.1::8000",
            "-e", "RINAVI_ENVIRONMENT=development",
            "-e", "RINAVI_DEV_SIGNIN_ENABLED=true",
            "-e", "RINAVI_RATE_LIMIT_DEV_SIGNIN=120/minute",
            "-e", f"RINAVI_DATABASE_URL=postgresql+asyncpg://rinavi:rinavi@{db}:5432/rinavi",
            "-e", "RINAVI_STORAGE_DIR=/data/vault",
            "-e", "RINAVI_STORAGE_ENCRYPTION_KEY_FILE=/keys/blob.key",
            "-e", "RINAVI_COOKIE_SECURE=false",
            "-v", f"{vault}:/data/vault",
            # --mount, not -v: a Windows path such as C:\\x contains a colon that
            # -v would read as a separator.
            "--mount", f"type=bind,source={key_file},target=/keys/blob.key,readonly",
            "--mount", f"type=bind,source={ROOT / 'scripts'},target=/app/scripts,readonly",
            IMAGE_TAG,
        )  # fmt: skip
        port = text(docker("port", name, "8000/tcp")).strip().splitlines()[0].rsplit(":", 1)[1]
        base = f"http://127.0.0.1:{port}"

        def healthy() -> bool:
            try:
                opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
                with opener.open(base + API + "/health", timeout=3) as response:
                    return response.status == 200
            except (OSError, urllib.error.URLError):
                return False

        self._wait(healthy, f"{name} /health", timeout=180)
        return base

    @staticmethod
    def _wait(condition: Any, what: str, *, timeout: int) -> None:
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            if condition():
                return
            time.sleep(2)
        raise DrillError(f"timed out waiting for {what}")

    def counts(self, db: str) -> dict[str, int]:
        result: dict[str, int] = {}
        for table in TABLES:
            out = text(
                docker(
                    "exec",
                    db,
                    "psql",
                    "-U",
                    "rinavi",
                    "-d",
                    "rinavi",
                    "-tAc",
                    f"select count(*) from {table}",
                )  # fmt: skip
            ).strip()
            result[table] = int(out)
        return result

    def blob_probe(self, api: str) -> tuple[int, bool, bool]:
        code = (
            "import pathlib,sys;"
            "fs=[p for p in pathlib.Path('/data/vault').rglob('*') if p.is_file()];"
            f"m=b'{self.marker}';"
            "print(len(fs),"
            "all(p.read_bytes().startswith(b'RINAVI-BLOB-1\\x00') for p in fs),"
            "all(m not in p.read_bytes() for p in fs))"
        )
        return parse_blob_report(text(docker("exec", api, "python", "-c", code)))

    def clear_previous_records(self) -> None:
        """Remove old gate records before this run can fail.

        A successful run followed by a failed rerun into the same directory
        must not leave the earlier PASS records behind. The preflight checks
        the file named by its environment variable, not whether that file is
        from this run.
        """
        self.out.mkdir(parents=True, exist_ok=True)
        for name in (
            "g6-wipe-record.md",
            "g7-backup-restore-record.md",
            "drill-FAILED.md",
        ):
            (self.out / name).unlink(missing_ok=True)

    def cleanup(self) -> list[str]:
        """Remove what the drill created and return what could not be removed.

        Removal is confirmed by asking Docker whether the object still exists,
        not by the exit status of the remove command: `network rm` fails for a
        network that was never created, which is not a leftover.
        """
        if self.args.keep:
            print(f"--keep: leaving containers {self.containers} and volumes {self.volumes}")
            return []
        leftovers: list[str] = []
        for name in reversed(self.containers):
            if not remove_docker_object("container", name):
                leftovers.append(f"container {name}")
        for volume in self.volumes:
            if not remove_docker_object("volume", volume):
                leftovers.append(f"volume {volume}")
        if not remove_docker_object("network", self.network):
            leftovers.append(f"network {self.network}")
        return leftovers

    # -- the drill -------------------------------------------------------

    def execute(self) -> None:
        ev = self.ev
        self.clear_previous_records()
        self.backup.mkdir(exist_ok=True)
        self.keys.mkdir(exist_ok=True)

        ev.docker_version = text(docker("version", "--format", "{{.Server.Version}}")).strip()
        if not self.args.skip_build:
            print("building the backend image (first run takes a few minutes)...")
            docker(
                "build",
                "-f",
                str(ROOT / "backend" / "Dockerfile"),
                "-t",
                IMAGE_TAG,
                str(ROOT),
                timeout=BUILD_TIMEOUT_S,
            )
        docker("image", "inspect", IMAGE_TAG)
        docker("pull", POSTGRES_IMAGE, check=False)
        ev.postgres_image_id = text(
            docker("image", "inspect", POSTGRES_IMAGE, "--format", "{{.Id}}")
        ).strip()[:19]
        docker("network", "create", self.network)

        # 1. Source stack with encrypted blobs.
        src_key = self.keys / "source.key"
        src_key.write_text(new_key_b64(), encoding="utf-8")
        src_db, src_api = f"{self.run_id}-src-db", f"{self.run_id}-src-api"
        src_vault = f"{self.run_id}-src-vault"
        self.start_db(src_db)
        base = self.start_api(src_api, src_db, src_vault, src_key)
        ev.passed("source stack", "PostgreSQL 16 and the API are up with a blob key configured")

        # 2. Seed two participants.
        kept, wiped = Participant(base), Participant(base)
        stamp = int(time.time())
        for person, label in ((kept, KEPT_LABEL), (wiped, WIPED_LABEL)):
            person.sign_in(f"drill+{label.lower()}-{stamp}@example.com")
            person.grant("documents.processing", "profile.storage")
            person.upload(
                f"{label.lower()}-income.txt",
                (
                    f"Applicant Name: Drill {label}\nAnnual Income: Rs. 1,20,000\n{self.marker}\n"
                ).encode(),
            )
        for person in (kept, wiped):
            status, data = person.read_document()
            if status != 200 or sha256_bytes(data) != person.document_sha:
                raise DrillError(f"source read-back failed: HTTP {status}")
        files, magic, marker_absent = self.blob_probe(src_api)
        if files < 2 or not magic or not marker_absent:
            raise DrillError(
                f"blobs are not encrypted on disk: files={files} magic={magic} "
                f"plaintext_absent={marker_absent}"
            )
        ev.passed(
            "seed and encryption at rest",
            f"2 participants, {files} blobs on disk all start with the ciphertext prefix and "
            "none contains the plaintext marker; both documents read back byte-for-byte",
        )

        # 3. Back up under one cut.
        docker("stop", src_api)
        ev.source_counts = timed(ev, "row counts on source", lambda: self.counts(src_db))
        dump = self.backup / "rinavi.dump"
        archive = self.backup / "vault.tar"
        key_copy = self.backup / "blob.key.bak"
        timed(
            ev,
            "pg_dump -Fc",
            lambda: docker(
                "exec", src_db, "pg_dump", "-U", "rinavi", "-Fc", "rinavi", stdout_path=dump
            ),
        )
        timed(
            ev,
            "vault archive",
            lambda: docker(
                "run",
                "--rm",
                "-v",
                f"{src_vault}:/data/vault:ro",
                "--entrypoint",
                "tar",
                IMAGE_TAG,
                "-C",
                "/data/vault",
                "-cf",
                "-",
                ".",
                stdout_path=archive,
            ),  # fmt: skip
        )
        shutil.copyfile(src_key, key_copy)
        for name, path in (
            ("database dump", dump),
            ("vault archive", archive),
            ("key file", key_copy),
        ):
            ev.sizes[name] = path.stat().st_size
            ev.hashes[name] = sha256_file(path)
            if ev.sizes[name] == 0:
                raise DrillError(f"{name} is empty")
        if ev.hashes["key file"] != sha256_file(src_key):
            raise DrillError("key copy differs from the original key")
        ev.passed(
            "backup under one cut",
            f"API stopped, then dump {ev.sizes['database dump']} B, vault archive "
            f"{ev.sizes['vault archive']} B and key copy {ev.sizes['key file']} B taken",
        )

        # 4. Destroy the source.
        for name in (src_api, src_db):
            docker("rm", "-f", name)
            self.containers.remove(name)
        docker("volume", "rm", "-f", src_vault)
        self.volumes.remove(src_vault)
        src_key.unlink()
        ev.passed(
            "source destroyed", "source containers, vault volume and the original key file are gone"
        )

        # 5. Restore from the backup directory alone.
        dst_db, dst_api = f"{self.run_id}-dst-db", f"{self.run_id}-dst-api"
        dst_vault = f"{self.run_id}-dst-vault"
        restored_key = self.keys / "restored.key"
        self.start_db(dst_db)
        timed(
            ev,
            "pg_restore --no-owner --exit-on-error",
            lambda: docker(
                "exec",
                "-i",
                dst_db,
                "pg_restore",
                "-U",
                "rinavi",
                "-d",
                "rinavi",
                "--no-owner",
                "--exit-on-error",
                stdin_path=dump,
            ),  # fmt: skip
        )
        self.volumes.append(dst_vault)
        docker("volume", "create", dst_vault)
        timed(
            ev,
            "vault restore",
            lambda: docker(
                # Mounted at /data/vault so the new empty volume takes the image's
                # ownership (the rinavi user) and the extract can write.
                "run",
                "--rm",
                "-i",
                "-v",
                f"{dst_vault}:/data/vault",
                "--entrypoint",
                "tar",
                IMAGE_TAG,
                "-C",
                "/data/vault",
                "-xf",
                "-",
                stdin_path=archive,
            ),  # fmt: skip
        )
        shutil.copyfile(key_copy, restored_key)
        ev.restored_counts = timed(ev, "row counts on restored", lambda: self.counts(dst_db))
        problems = diff_counts(ev.source_counts, ev.restored_counts)
        if problems:
            raise DrillError("row counts differ after restore: " + "; ".join(problems))
        ev.passed("row counts", f"all {len(TABLES)} tables identical on source and restored copy")

        base = self.start_api(dst_api, dst_db, dst_vault, restored_key)
        # The pre-backup Participant still points at the source API, which was
        # destroyed above. Re-point it before checking the restored session.
        kept.base = base
        wiped.base = base
        status, me = kept.whoami(kept.session_cookie)
        if status != 200 or me["id"] != kept.user_id:
            raise DrillError(f"pre-backup session not accepted after restore: HTTP {status}")
        ev.passed(
            "pre-backup session",
            "the cookie issued before the backup authenticates the restored copy",
        )
        restored = Participant(base)
        restored.document_id = kept.document_id
        status, data = restored.read_document(cookie=kept.session_cookie)
        if status != 200 or sha256_bytes(data) != kept.document_sha:
            raise DrillError(f"restored document differs or is unreadable: HTTP {status}")
        ev.document_sha_source = kept.document_sha
        ev.document_sha_restored = sha256_bytes(data)
        ev.passed(
            "document bytes",
            f"restored document sha256 {kept.document_sha[:16]}... equals the pre-backup value",
        )

        # Control: same database and vault, a different key. Must not read.
        bad_key = self.keys / "wrong.key"
        bad_key.write_text(new_key_b64(), encoding="utf-8")
        bad_api = f"{self.run_id}-bad-api"
        bad_base = self.start_api(bad_api, dst_db, dst_vault, bad_key)
        control = Participant(bad_base)
        control.document_id = kept.document_id
        # The session must be accepted here, or a 401 would pass this control
        # without saying anything about the key.
        status, _ = control.whoami(kept.session_cookie)
        if status != 200:
            raise DrillError(f"control run could not authenticate the session: HTTP {status}")
        status, data = control.read_document(cookie=kept.session_cookie)
        ev.control_status = status
        if status == 200 or kept.document_sha == sha256_bytes(data):
            raise DrillError(
                f"a different key read the document (HTTP {status}); key does not matter"
            )
        docker("rm", "-f", bad_api)
        self.containers.remove(bad_api)
        ev.passed(
            "control: wrong key",
            f"restoring the same database and vault with a different key gave HTTP {status}",
        )

        # 6. Wipe the throwaway participant on the restored stack.
        def in_api(*cmd: str, check: bool = True) -> subprocess.CompletedProcess[bytes]:
            return docker("exec", dst_api, "python", *cmd, check=check)

        before = in_api(
            "/app/scripts/verify_wipe.py",
            "--user",
            wiped.user_id,
            "--label",
            WIPED_LABEL,
            check=False,
        )
        ev.verify_before = text(before)
        if before.returncode != 1 or "verdict: INCOMPLETE" not in ev.verify_before:
            raise DrillError("verification found nothing before the wipe, so it proves nothing")
        wipe = in_api("/app/scripts/wipe_session.py", "--user", wiped.user_id)
        ev.wipe_output = text(wipe)
        after = in_api(
            "/app/scripts/verify_wipe.py",
            "--user",
            wiped.user_id,
            "--label",
            WIPED_LABEL,
            check=False,
        )
        ev.verify_after = text(after)
        if after.returncode != 0 or "verdict: clean" not in ev.verify_after:
            raise DrillError(f"verification after the wipe is not clean:\n{ev.verify_after}")
        ev.passed("wipe", "wipe_session.py completed and verify_wipe.py read back: verdict clean")
        gone, _ = wiped.whoami(wiped.session_cookie)
        if gone == 200:
            raise DrillError("the wiped participant's session still authenticates")
        status, data = restored.read_document(cookie=kept.session_cookie)
        if status != 200 or sha256_bytes(data) != kept.document_sha:
            raise DrillError(f"the wipe damaged the kept participant's document: HTTP {status}")
        ev.passed(
            "isolation",
            "the wiped participant's session no longer works; the kept participant's document "
            "is unchanged",
        )

    def write_records(self) -> None:
        # Render both first: if either is incomplete, neither record is written.
        g7 = render_g7_record(self.ev)
        g6 = render_g6_record(self.ev)
        g7_path = self.out / "g7-backup-restore-record.md"
        g6_path = self.out / "g6-wipe-record.md"
        g7_path.write_text(g7, encoding="utf-8")
        try:
            g6_path.write_text(g6, encoding="utf-8")
        except OSError:
            g7_path.unlink(missing_ok=True)
            raise
        print()
        print(f"Wrote {self.out / 'g7-backup-restore-record.md'}")
        print(f"Wrote {self.out / 'g6-wipe-record.md'}")
        print("Point the preflight at them:")
        print(f"  RINAVI_BACKUP_DRILL_FILE={self.out / 'g7-backup-restore-record.md'}")
        print(f"  RINAVI_WIPE_RECORD_FILE={self.out / 'g6-wipe-record.md'}")

    def write_failure(self, error: str) -> None:
        lines = [
            "# Drill FAILED",
            "",
            f"Date: {self.ev.date}. This is not a gate record and clears nothing.",
            "",
            f"**Failure:** {error}",
            "",
            "## Checks that passed before the failure",
            "",
        ]
        lines += [f"- {name}: {detail}" for name, detail in self.ev.checks] or ["- none"]
        (self.out / "drill-FAILED.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawTextHelpFormatter
    )
    parser.add_argument(
        "--out-dir",
        default=f"pilot-drill-{datetime.now(UTC).strftime('%Y-%m-%d')}",
        help="where the backup, keys and records are written (default: ./pilot-drill-<date>)",
    )
    parser.add_argument(
        "--skip-build", action="store_true", help=f"reuse the existing {IMAGE_TAG} image"
    )
    parser.add_argument(
        "--keep", action="store_true", help="leave containers and volumes for inspection"
    )
    parser.add_argument(
        "--rung",
        default="rung 1 - local only, nothing reachable from the internet",
        help="the ADR-0004 rung this host is at; recorded in the output",
    )
    args = parser.parse_args(argv)

    if shutil.which("docker") is None:
        print("docker is not on PATH", file=sys.stderr)
        return 2
    drill = Drill(args)
    if drill.out.is_relative_to(ROOT):
        print(
            f"warning: {drill.out} is inside the repository; it contains a database dump and "
            "key copy. The default pilot-drill-*/ path is gitignored.",
            file=sys.stderr,
        )
    code = 0
    leftovers: list[str] = []
    try:
        try:
            drill.execute()
            drill.write_records()
        except Exception as error:  # noqa: BLE001 - every failure must leave a FAILED marker
            print(f"FAIL  {error}", file=sys.stderr)
            drill.out.mkdir(parents=True, exist_ok=True)
            drill.write_failure(str(error))
            print(
                f"No gate record was written; see {drill.out / 'drill-FAILED.md'}", file=sys.stderr
            )
            code = 1
    finally:
        try:
            leftovers = drill.cleanup()
        except Exception as error:  # noqa: BLE001 - report it, do not lose the drill's own result
            leftovers = [f"cleanup stopped early: {error}"]
    if leftovers:
        print(
            "WARNING  cleanup is incomplete; remove these by hand (they hold synthetic data): "
            + ", ".join(leftovers),
            file=sys.stderr,
        )
        code = code or EXIT_CLEANUP_INCOMPLETE
    return code

if __name__ == "__main__":
    raise SystemExit(main())
