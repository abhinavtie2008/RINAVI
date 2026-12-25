#!/usr/bin/env python3
"""G7 backup, restore and key-custody rehearsal, native (no Docker).

Rehearses pilot-runbook.md section 11 with one disposable synthetic drill
identity: seed it through the pilot-invite path, stop the writer, take one
backup set (database dump, vault archive, key copy, manifest) under one cut,
restore it into a separate disposable database and directory, verify the
restore, exercise failure cases, wipe the drill identity from both
environments, destroy the set and remove every temporary artefact.

    python scripts/g7_backup_rehearsal.py --backup-root D:\\rinavi-backup
    python scripts/g7_backup_rehearsal.py --backup-root /scratch/set --evidence-file out.json

It reads the same environment as the app (RINAVI_DATABASE_URL,
RINAVI_STORAGE_DIR, RINAVI_STORAGE_ENCRYPTION_KEY_FILE, pilot invites on and
dev sign-in off). Run it with the application STOPPED: it starts its own source
instance on 127.0.0.1 so it controls the cut. Needs `pg_dump`, `pg_restore`
and `psql` on PATH, and the backend virtualenv's Python.

What it will not do:

- Refuse to start if any account other than a drill identity exists. A set may
  only be taken between sessions with no live participant (runbook section 11).
- Overwrite the source database, vault or key. Restores go to a new database
  and new temporary directories.
- Delete anything it did not write. It writes one `g7-drill-<timestamp>`
  directory under --backup-root and removes exactly that.
- Print the key, a cookie or a token. It compares keys by SHA-256 only.

What it cannot do: check the removable drive. Whether --backup-root is the
approved BitLocker drive, who can open it, where its recovery key lives and
whether the folder syncs to a cloud account are manual checks (see the G7
report). Pointing --backup-root at an ordinary folder proves the procedure and
nothing about the drive.

Tested on Linux only. The pg_dump/pg_restore and archive steps use no shell,
so they should work on Windows; the "listening only on loopback" check reads
/proc and is reported as "not checked" elsewhere.

Exit code: 0 only if the real set passes every check, every failure case is
reported as a failure, both wipes read clean, the old sessions get 401 and the
set and all temporary artefacts are gone. Anything else exits 1.
"""

from __future__ import annotations

import argparse
import hashlib
import http.cookiejar
import io
import json
import os
import platform
import re
import shutil
import socket
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.error
import urllib.request
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parent.parent
BACKEND = ROOT / "backend"
API = "/api/v1"
LOOPBACK = "127.0.0.1"
DB_NAME = re.compile(r"^[a-z][a-z0-9_]{0,62}$")

DOC_INCOME = (
    "SPECIMEN - SYNTHETIC DATA - NOT A REAL DOCUMENT\n"
    "Applicant Name: Specimen Drill Person\nFather's Name: Specimen Drill Parent\n"
    "Date of Birth: 01/01/1990\nGender: Female\n"
    "Address: 1 Specimen Lane, Test Nagar\nAnnual Income: Rs. 1,00,000\n"
)
# The only live service requires an identity proof, and the classifier produces
# "identity" only from an Aadhaar-shaped field. Aadhaar numbers never start
# with 0, so this placeholder is not a valid number.
DOC_IDENTITY = (
    "SPECIMEN - SYNTHETIC DATA - NOT A REAL DOCUMENT\n"
    "Applicant Name: Specimen Drill Person\nAddress: 1 Specimen Lane, Test Nagar\n"
    "Aadhaar: 0000 0000 0000\n"
)
CONSENTS = (
    "documents.processing",
    "profile.storage",
    "applications.preparation",
    "locker.tracking",
)


class Drill(Exception):
    """A step failed in a way that makes the rest meaningless."""


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def now() -> float:
    return time.perf_counter()


def ms(start: float) -> int:
    return round((now() - start) * 1000)


class Pg:
    """psql, pg_dump and pg_restore against one server, credentials from a URL."""

    def __init__(self, database_url: str) -> None:
        parts = urlsplit(database_url.replace("+asyncpg", "").replace("+psycopg", ""))
        self.host = parts.hostname or LOOPBACK
        self.port = str(parts.port or 5432)
        self.user = unquote(parts.username or "")
        self.password = unquote(parts.password or "")
        self.database = parts.path.lstrip("/")
        if self.host not in {LOOPBACK, "localhost", "::1"}:
            raise Drill(f"refusing: database host {self.host!r} is not loopback")

    def url_for(self, database: str, original: str) -> str:
        return original.rsplit("/", 1)[0] + "/" + database

    def _base(self, tool: str, database: str) -> list[str]:
        return [tool, "-h", self.host, "-p", self.port, "-U", self.user, "-d", database]

    def _env(self) -> dict[str, str]:
        return dict(os.environ, PGPASSWORD=self.password)

    def sql(self, query: str, database: str | None = None) -> str:
        cmd = self._base("psql", database or self.database) + ["-qAtX", "-c", query]
        done = subprocess.run(cmd, env=self._env(), capture_output=True, text=True)
        if done.returncode:
            raise Drill(f"psql failed: {done.stderr.strip()[:200]}")
        return done.stdout.strip()

    def dump(self, out: Path) -> subprocess.CompletedProcess[str]:
        cmd = self._base("pg_dump", self.database) + ["-Fc", "-f", str(out)]
        return subprocess.run(cmd, env=self._env(), capture_output=True, text=True)

    def restore(self, database: str, dump: Path) -> subprocess.CompletedProcess[str]:
        cmd = self._base("pg_restore", database) + ["--no-owner", "--exit-on-error", str(dump)]
        return subprocess.run(cmd, env=self._env(), capture_output=True, text=True)

    def create(self, database: str) -> None:
        if not DB_NAME.match(database):
            raise Drill(f"unsafe database name {database!r}")
        self.sql(f'CREATE DATABASE "{database}"', database="postgres")

    def drop(self, database: str) -> None:
        if not DB_NAME.match(database):
            raise Drill(f"unsafe database name {database!r}")
        self.sql(f'DROP DATABASE IF EXISTS "{database}" WITH (FORCE)', database="postgres")

    def exists(self, database: str) -> bool:
        found = self.sql(
            f"SELECT count(*) FROM pg_database WHERE datname = '{database}'", database="postgres"
        )
        return found == "1"

    def counts(self, database: str) -> dict[str, int]:
        tables = self.sql(
            "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1",
            database=database,
        ).splitlines()
        return {
            table: int(self.sql(f'SELECT count(*) FROM "{table}"', database=database))
            for table in tables
        }


class Client:
    """One synthetic participant talking to one API over a cookie jar."""

    def __init__(self, port: int) -> None:
        self.base = f"http://{LOOPBACK}:{port}{API}"
        self.jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(
            urllib.request.ProxyHandler({}), urllib.request.HTTPCookieProcessor(self.jar)
        )

    def request(
        self,
        method: str,
        path: str,
        payload: Any = None,
        *,
        file: tuple[str, bytes] | None = None,
        cookie: str | None = None,
        raw: bool = False,
    ) -> tuple[int, Any]:
        body: bytes | None = None
        content_type: str | None = None
        if payload is not None:
            body, content_type = json.dumps(payload).encode(), "application/json"
        if file is not None:
            boundary = "----g7" + uuid.uuid4().hex
            name, content = file
            body = (
                f'--{boundary}\r\nContent-Disposition: form-data; name="file"; '
                f'filename="{name}"\r\nContent-Type: text/plain\r\n\r\n'
            ).encode() + content + f"\r\n--{boundary}--\r\n".encode()
            content_type = f"multipart/form-data; boundary={boundary}"
        request = urllib.request.Request(self.base + path, data=body, method=method)
        if content_type:
            request.add_header("Content-Type", content_type)
        if cookie is not None:
            request.add_header("Cookie", f"rinavi_session={cookie}")
        try:
            with self.opener.open(request, timeout=30) as response:
                status, data = response.status, response.read()
        except urllib.error.HTTPError as error:
            status, data = error.code, error.read()
        if raw:
            return status, data
        try:
            return status, (json.loads(data) if data else None)
        except ValueError:
            return status, data

    def cookie(self) -> str:
        return next((c.value for c in self.jar if c.name == "rinavi_session"), "")


class Api:
    """One uvicorn process on loopback, started from the backend virtualenv."""

    def __init__(self, python: str, env: dict[str, str], port: int, log: Path) -> None:
        self.port = port
        self.env = env
        self.python = python
        self.log = log
        self.proc: subprocess.Popen[bytes] | None = None

    def start(self) -> None:
        # A health check that reaches some other server proves nothing, so a
        # busy port is a hard stop, not a retry.
        with socket.socket() as probe:
            probe.settimeout(0.5)
            if probe.connect_ex((LOOPBACK, self.port)) == 0:
                raise Drill(f"port {self.port} is already in use")
        handle = self.log.open("ab")
        self.proc = subprocess.Popen(
            [
                self.python, "-m", "uvicorn", "app.main:app",
                "--host", LOOPBACK, "--port", str(self.port), "--log-level", "warning",
            ],
            cwd=BACKEND, env=self.env, stdout=handle, stderr=handle,
        )  # fmt: skip
        deadline = time.monotonic() + 40
        while time.monotonic() < deadline:
            if self.proc.poll() is not None:
                raise Drill(f"API on {self.port} exited early (code {self.proc.returncode})")
            try:
                status, _ = Client(self.port).request("GET", "/health")
                if status == 200:
                    return
            except (urllib.error.URLError, ConnectionError, OSError):
                pass
            time.sleep(0.3)
        raise Drill(f"API on {self.port} did not become healthy")

    def stop(self) -> None:
        if self.proc is not None and self.proc.poll() is None:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=15)
            except subprocess.TimeoutExpired:
                self.proc.kill()
                self.proc.wait()
        self.proc = None

    def listening_only_on_loopback(self) -> tuple[bool | None, str]:
        """True when every listener on this port is 127.0.0.1. None if unknowable."""
        if not Path("/proc/net/tcp").exists():
            return None, "not checked: needs /proc (Linux)"
        hex_port = f"{self.port:04X}"
        addresses: list[str] = []
        for table in ("/proc/net/tcp", "/proc/net/tcp6"):
            if not Path(table).exists():
                continue
            for line in Path(table).read_text().splitlines()[1:]:
                fields = line.split()
                local, state = fields[1], fields[3]
                address, port = local.rsplit(":", 1)
                if port == hex_port and state == "0A":
                    addresses.append(address)
        if not addresses:
            return None, "no listener found"
        loopback = {"0100007F", "00000000000000000000000001000000"}
        return all(a in loopback for a in addresses), f"{len(addresses)} listener(s)"


def run_script(python: str, env: dict[str, str], name: str, *args: str) -> tuple[int, str, str]:
    done = subprocess.run(
        [python, "-I", str(ROOT / "scripts" / name), *args],
        env=env, capture_output=True, text=True, cwd=ROOT,
    )  # fmt: skip
    return done.returncode, done.stdout, done.stderr


def seed(
    python: str, env: dict[str, str], port: int, label: str
) -> tuple[dict[str, Any], str]:
    """Create the drill identity through the real invite path. Returns facts and cookie."""
    code, out, err = run_script(python, env, "pilot_invite.py", "issue", "--label", label)
    match = re.search(r"token=(\S+)", out)
    if code or not match:
        raise Drill(f"pilot_invite.py issue failed: {err.strip()[:200]}")
    client = Client(port)
    status, user = client.request("POST", "/auth/pilot-invite/consume", {"token": match.group(1)})
    if status != 200:
        raise Drill(f"invite consume returned {status}")
    for purpose in CONSENTS:
        status, _ = client.request("POST", "/consent/grants", {"purpose": purpose})
        if status != 201:
            raise Drill(f"consent {purpose} returned {status}")

    def upload(name: str, text: str) -> dict[str, Any]:
        status, doc = client.request("POST", "/vault/documents", file=(name, text.encode()))
        if status != 201 or doc["status"] != "processed":
            raise Drill(f"upload {name} returned {status}")
        return doc

    income = upload("specimen-income.txt", DOC_INCOME)
    identity = upload("specimen-identity.txt", DOC_IDENTITY)
    status, values = client.request("POST", "/profile/values/promote", {"document_id": income["id"]})
    if status != 200 or not values:
        raise Drill(f"profile promote returned {status}")
    for value in values:
        status, _ = client.request("POST", f"/profile/values/{value['id']}/confirm")
        if status != 200:
            raise Drill(f"profile confirm returned {status}")
    slug = {"service_slug": "delhi-income-certificate"}
    status, draft = client.request("POST", "/applications/drafts", slug)
    if status != 201:
        raise Drill(f"draft create returned {status}")
    base = f"/applications/drafts/{draft['id']}"
    client.request("PUT", f"{base}/fields/purpose", {"value": "Specimen purpose"})
    for group, doc in (
        ("income_evidence", income), ("identity_proof", identity), ("residence_proof", identity)
    ):  # fmt: skip
        status, _ = client.request("PUT", f"{base}/documents/{doc['id']}", {"group_id": group})
        if status != 200:
            raise Drill(f"link {group} returned {status}")
    status, declared = client.request("PUT", f"{base}/declaration", {"confirmed": True})
    if status != 200 or declared["validation"]:
        raise Drill("draft still has unresolved issues")
    status, case = client.request("POST", f"{base}/complete")
    if status != 200:
        raise Drill(f"complete returned {status}")
    status, _ = client.request(
        "POST", f"/locker/cases/{case['id']}/events",
        {"type": "submitted", "reference_number": "SPECIMEN-DRILL-1"},
    )  # fmt: skip
    if status != 200:
        raise Drill(f"case event returned {status}")
    status, _ = client.request("POST", "/applications/drafts", slug)  # a second, open draft
    if status != 201:
        raise Drill(f"second draft returned {status}")
    facts = {
        "user_id": user["id"],
        "income_document_id": income["id"],
        "income_sha256": sha256_bytes(DOC_INCOME.encode()),
        "profile_values": len(values),
    }
    return facts, client.cookie()


class Restored:
    """One restore of one set into a disposable database and directory."""

    def __init__(self, ctx: Context, set_dir: Path, tag: str) -> None:
        self.ctx = ctx
        self.set_dir = set_dir
        self.tag = tag
        self.database = f"rinavi_g7_{tag}_{ctx.stamp}".lower()
        self.work = Path(tempfile.mkdtemp(prefix=f"g7-restore-{tag}-", dir=ctx.tmp))
        self.vault = self.work / "vault"
        self.key = self.work / "storage.key"
        self.api: Api | None = None
        self.checks: list[tuple[str, bool, str]] = []
        self.timing: dict[str, int] = {}

    # -- recording -----------------------------------------------------------
    def check(self, name: str, ok: bool, detail: str = "") -> bool:
        self.checks.append((name, bool(ok), detail))
        return bool(ok)

    @property
    def passed(self) -> bool:
        return bool(self.checks) and all(ok for _, ok, _ in self.checks)

    def failures(self) -> list[str]:
        return [f"{name}: {detail}" if detail else name for name, ok, detail in self.checks if not ok]

    def env(self) -> dict[str, str]:
        return dict(
            self.ctx.env,
            RINAVI_DATABASE_URL=self.ctx.pg.url_for(
                self.database, self.ctx.env["RINAVI_DATABASE_URL"]
            ),
            RINAVI_STORAGE_DIR=str(self.vault),
            RINAVI_STORAGE_ENCRYPTION_KEY_FILE=str(self.key),
        )

    # -- the verification ----------------------------------------------------
    def verify(self) -> None:
        ctx, expected = self.ctx, self.ctx.expected
        started = now()
        manifest_path = self.set_dir / "manifest.json"
        try:
            manifest = json.loads(manifest_path.read_text())
        except (OSError, ValueError) as error:
            self.check("manifest readable", False, type(error).__name__)
            return
        artefacts = manifest["artefacts"]
        for name, meta in artefacts.items():
            path = self.set_dir / name
            ok = path.is_file() and sha256_file(path) == meta["sha256"]
            self.check(
                f"artefact {name} present and matches manifest",
                ok,
                "missing" if not path.is_file() else ("" if ok else "checksum differs"),
            )
        # Nothing below may report success for an unusable set, but run it all
        # so every reason is recorded. Each step is guarded on its inputs.
        dump, archive, keyfile = (self.set_dir / n for n in ("db.dump", "vault.tar.gz", "storage.key"))

        restored_db = False
        if dump.is_file():
            ctx.pg.create(self.database)
            began = now()
            done = ctx.pg.restore(self.database, dump)
            self.timing["pg_restore_ms"] = ms(began)
            restored_db = self.check(
                "database restore (pg_restore --exit-on-error)",
                done.returncode == 0,
                "" if done.returncode == 0 else done.stderr.strip().splitlines()[-1][:120],
            )
        else:
            self.check("database restore (pg_restore --exit-on-error)", False, "no dump")

        rows: list[tuple[str, str]] = []
        if restored_db:
            got = ctx.pg.counts(self.database)
            diff = {
                t: (manifest["row_counts"].get(t), got.get(t))
                for t in set(got) | set(manifest["row_counts"])
                if manifest["row_counts"].get(t) != got.get(t)
            }
            self.check("row counts equal the source at the cut", not diff, str(diff)[:200])
            self.check(
                "schema revision equals the source",
                ctx.pg.sql("SELECT version_num FROM alembic_version", database=self.database)
                == manifest["alembic_version"],
            )
            rows = [
                tuple(r.split("|"))  # type: ignore[misc]
                for r in ctx.pg.sql(
                    "SELECT user_id::text || '|' || id::text FROM documents ORDER BY 1",
                    database=self.database,
                ).splitlines()
            ]

        extracted = False
        if archive.is_file():
            began = now()
            try:
                self.vault.mkdir()
                with tarfile.open(archive, "r:gz") as tar:
                    tar.extractall(self.vault, filter="data")
                extracted = True
            except (tarfile.TarError, OSError, EOFError) as error:
                self.check("vault archive extracts completely", False, type(error).__name__)
            self.timing["vault_extract_ms"] = ms(began)
        else:
            self.check("vault archive extracts completely", False, "no archive")
        if extracted:
            files = sorted(
                p.relative_to(self.vault).as_posix() for p in self.vault.rglob("*") if p.is_file()
            )
            self.check(
                "vault files equal the archive manifest",
                files == manifest["vault_files"],
                f"{len(files)} vs {len(manifest['vault_files'])}",
            )
            if restored_db:
                wanted = sorted(f"{u}/{d}.bin" for u, d in rows)
                self.check(
                    "every documents row has its blob, and no blob lacks a row (same cut)",
                    files == wanted,
                    f"{len(files)} blob(s), {len(wanted)} row(s)",
                )

        key_ok = keyfile.is_file() and sha256_file(keyfile) == ctx.key_sha256
        self.check(
            "key copy equals the source key (by SHA-256, not shown)",
            key_ok,
            "missing" if not keyfile.is_file() else "",
        )
        if keyfile.is_file():
            shutil.copyfile(keyfile, self.key)

        # The application read. Only attempted when every input exists, because
        # that is the only way to learn that the pieces work together.
        ready = restored_db and extracted and self.key.is_file()
        if not ready:
            self.check(
                "application restore complete (database + vault + key together)",
                False,
                "database-only or partial restore is not an application restore",
            )
        else:
            self.read_back(expected)
        self.timing["verify_total_ms"] = ms(started)

    def read_back(self, expected: dict[str, Any]) -> None:
        ctx = self.ctx
        self.api = Api(ctx.python, self.env(), ctx.restore_port, ctx.tmp / f"api-{self.tag}.log")
        try:
            began = now()
            self.api.start()
            self.timing["api_start_ms"] = ms(began)
        except Drill as error:
            self.check("restored application starts with the restored key", False, str(error)[:120])
            return
        self.check("restored application starts with the restored key", True)
        loopback, detail = self.api.listening_only_on_loopback()
        self.check(
            "restored application listens on loopback only",
            loopback is True or (loopback is None and detail.startswith("not checked")),
            detail,
        )
        client = Client(ctx.restore_port)
        cookie = expected["cookie"]
        status, _ = client.request("GET", "/auth/me", cookie=cookie)
        self.check("pre-backup session authenticates on the restore", status == 200, str(status))
        began = now()
        status, body = client.request(
            "GET", f"/vault/documents/{expected['income_document_id']}/content",
            cookie=cookie, raw=True,
        )  # fmt: skip
        self.timing["document_fetch_ms"] = ms(began)
        self.check(
            "restored document bytes read with the restored key",
            status == 200 and sha256_bytes(body) == expected["income_sha256"],
            f"status {status}"
            if status != 200
            else ("" if sha256_bytes(body) == expected["income_sha256"] else "SHA-256 differs"),
        )
        for label, path, want in (
            ("profile values", "/profile/values", expected["profile_values"]),
            ("drafts", "/applications/drafts", 2),
            ("cases", "/locker/cases", 1),
        ):
            status, data = client.request("GET", path, cookie=cookie)
            self.check(
                f"restored {label} readable",
                status == 200 and isinstance(data, list) and len(data) == want,
                f"status {status}",
            )

    # -- wipe and teardown ---------------------------------------------------
    def stop_api(self) -> None:
        if self.api is not None:
            self.api.stop()

    def teardown(self) -> list[str]:
        """Remove the restored database and directory. Returns what is left."""
        self.stop_api()
        left: list[str] = []
        try:
            if self.ctx.pg.exists(self.database):
                self.ctx.pg.drop(self.database)
            if self.ctx.pg.exists(self.database):
                left.append(f"database {self.database}")
        except Drill as error:
            left.append(f"database {self.database} ({error})")
        shutil.rmtree(self.work, ignore_errors=True)
        if self.work.exists():
            left.append(str(self.work))
        return left


class Context:
    def __init__(self, args: argparse.Namespace) -> None:
        self.args = args
        self.python = args.python
        self.env = dict(os.environ)
        for name in (
            "RINAVI_DATABASE_URL", "RINAVI_STORAGE_DIR", "RINAVI_STORAGE_ENCRYPTION_KEY_FILE",
        ):  # fmt: skip
            if not self.env.get(name):
                raise Drill(f"{name} is not set")
        if self.env.get("RINAVI_PILOT_INVITES_ENABLED", "").lower() != "true":
            raise Drill("RINAVI_PILOT_INVITES_ENABLED must be true (the invite path is the drill's)")
        if self.env.get("RINAVI_DEV_SIGNIN_ENABLED", "").lower() == "true":
            raise Drill("RINAVI_DEV_SIGNIN_ENABLED must be off")
        self.pg = Pg(self.env["RINAVI_DATABASE_URL"])
        self.source_vault = Path(self.env["RINAVI_STORAGE_DIR"])
        self.source_key = Path(self.env["RINAVI_STORAGE_ENCRYPTION_KEY_FILE"])
        if not self.source_key.is_file():
            raise Drill("the source key file does not exist")
        self.key_sha256 = sha256_file(self.source_key)
        self.stamp = datetime.now(UTC).strftime("%Y%m%dt%H%M%Sz")
        self.tmp = Path(tempfile.mkdtemp(prefix="g7-drill-tmp-"))
        self.restore_port = args.restore_port
        self.expected: dict[str, Any] = {}
        self.ev: dict[str, Any] = {"timings_ms": {}, "sizes_bytes": {}}

    def source_env(self) -> dict[str, str]:
        return dict(self.env)


def tar_vault(vault: Path, out: Path, *, tamper_blob: bool = False, half: bool = False) -> list[str]:
    files = sorted(p for p in vault.rglob("*") if p.is_file())
    names = [p.relative_to(vault).as_posix() for p in files]
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w:gz") as tar:
        for path, name in zip(files, names, strict=True):
            data = path.read_bytes()
            if tamper_blob:
                data = data[:-1] + bytes([data[-1] ^ 0x01])
            info = tarfile.TarInfo(name)
            info.size = len(data)
            info.mtime = int(path.stat().st_mtime)
            tar.addfile(info, io.BytesIO(data))
    blob = buffer.getvalue()
    out.write_bytes(blob[: len(blob) // 2] if half else blob)
    return names


def write_manifest(set_dir: Path, base: dict[str, Any]) -> None:
    artefacts = {}
    for name in ("db.dump", "vault.tar.gz", "storage.key"):
        path = set_dir / name
        if path.is_file():
            artefacts[name] = {"bytes": path.stat().st_size, "sha256": sha256_file(path)}
    (set_dir / "manifest.json").write_text(json.dumps(dict(base, artefacts=artefacts), indent=1))


def destroy_set(set_dir: Path) -> list[str]:
    """Remove exactly the files this drill wrote, then the directory. Returns leftovers."""
    for name in ("db.dump", "vault.tar.gz", "storage.key", "manifest.json"):
        (set_dir / name).unlink(missing_ok=True)
    try:
        set_dir.rmdir()
    except OSError:
        pass
    return [str(p) for p in ([set_dir] if set_dir.exists() else [])]


def rehearse(ctx: Context) -> bool:
    args, pg, ev, python = ctx.args, ctx.pg, ctx.ev, ctx.python
    backup_root = Path(args.backup_root)
    if not backup_root.is_dir():
        raise Drill("--backup-root must be an existing directory (the approved drive)")
    users = int(pg.sql("SELECT count(*) FROM users"))
    if users:
        raise Drill(
            f"refusing: {users} account(s) exist. A set is taken between sessions with no live "
            "participant (runbook section 11); wipe them first"
        )
    if int(pg.sql(f"SELECT count(*) FROM pilot_invites WHERE label = '{args.label.upper()}'")):
        raise Drill("refusing: invites already exist for the drill label")
    ev["environment"] = {
        "os": f"{platform.system()} {platform.release()}",
        "python": platform.python_version(),
        "postgres_client": subprocess.run(
            ["pg_dump", "--version"], capture_output=True, text=True
        ).stdout.strip(),
        "postgres_server": pg.sql("SHOW server_version"),
        "docker": "not used (native rehearsal)",
        "application_commit": subprocess.run(
            ["git", "rev-parse", "--short", "HEAD"], cwd=ROOT, capture_output=True, text=True
        ).stdout.strip() or "unknown",
        "alembic_revision": pg.sql("SELECT version_num FROM alembic_version"),
    }
    set_dir = backup_root / f"g7-drill-{ctx.stamp}"
    cleanup: dict[str, list[str]] = {}
    source_api = Api(python, ctx.source_env(), args.api_port, ctx.tmp / "api-source.log")
    restored: Restored | None = None
    ok = False
    try:
        # 1. Seed through the real invite path, with the source writer running.
        source_api.start()
        began = now()
        facts, cookie = seed(python, ctx.source_env(), args.api_port, args.label)
        ev["timings_ms"]["seed"] = ms(began)
        ctx.expected = dict(facts, cookie=cookie)
        user_id = facts["user_id"]
        blobs = sorted(p for p in ctx.source_vault.rglob("*.bin") if p.is_file())
        sealed = [b for b in blobs if b.read_bytes().startswith(b"RINAVI-BLOB-1\x00")]
        ev["source"] = {
            "encrypted_blobs": f"{len(sealed)} of {len(blobs)} carry the AES-GCM header",
            "plaintext_in_vault": any(b"SPECIMEN" in b.read_bytes() for b in blobs),
        }
        if len(sealed) != len(blobs) or not blobs:
            raise Drill("vault blobs are not all sealed; encryption is not configured")

        # 2. The cut: stop the only writer, then read and copy.
        source_api.stop()
        set_dir.mkdir()
        cut = datetime.now(UTC).isoformat(timespec="milliseconds")
        counts = pg.counts(pg.database)
        ev["source_row_counts"] = counts
        t_total = now()
        began = now()
        done = pg.dump(set_dir / "db.dump")
        ev["timings_ms"]["pg_dump"] = ms(began)
        if done.returncode:
            raise Drill("pg_dump failed")
        began = now()
        vault_files = tar_vault(ctx.source_vault, set_dir / "vault.tar.gz")
        ev["timings_ms"]["vault_archive"] = ms(began)
        began = now()
        shutil.copyfile(ctx.source_key, set_dir / "storage.key")
        ev["timings_ms"]["key_copy"] = ms(began)
        write_manifest(
            set_dir,
            {
                "cut_utc": cut,
                "row_counts": counts,
                "alembic_version": ev["environment"]["alembic_revision"],
                "vault_files": vault_files,
            },
        )
        ev["timings_ms"]["backup_total"] = ms(t_total)
        ev["sizes_bytes"] = {
            n: (set_dir / n).stat().st_size
            for n in ("db.dump", "vault.tar.gz", "storage.key", "manifest.json")
        }
        ev["backup_cut_utc"] = cut
        ev["key_copy_equals_source"] = sha256_file(set_dir / "storage.key") == ctx.key_sha256
        ev["set_contents"] = sorted(p.name for p in set_dir.iterdir())

        # 3. The real restore.
        restored = Restored(ctx, set_dir, "real")
        began = now()
        restored.verify()
        ev["timings_ms"]["restore_and_verify_total"] = ms(began)
        ev["restore_timings_ms"] = restored.timing
        ev["restore_checks"] = [
            {"check": n, "ok": o, **({"detail": d} if d else {})} for n, o, d in restored.checks
        ]
        ev["restore_passed"] = restored.passed

        # 4. Failure cases, each from a private copy of the real set. The real
        #    restore's application must not still hold the restore port.
        restored.stop_api()
        ev["failure_cases"] = failure_cases(ctx, set_dir, base_manifest=json.loads(
            (set_dir / "manifest.json").read_text()))

        # 5. Wipe the drill identity from both environments, source first.
        restored.stop_api()
        wipes: dict[str, Any] = {}
        for name, env in (("source", ctx.source_env()), ("restored", restored.env())):
            code, _out, err = run_script(python, env, "wipe_session.py", "--user", user_id)
            vcode, vout, _ = run_script(
                python, env, "verify_wipe.py", "--user", user_id, "--label", args.label.upper()
            )
            wipes[name] = {
                "wipe_exit": code,
                "verify_exit": vcode,
                "verdict": next(
                    (line for line in vout.splitlines() if line.startswith("verdict")), "none"
                ),
                "counts": next((l for l in vout.splitlines() if l.startswith("counts")), ""),
                "blobs": next((l for l in vout.splitlines() if l.startswith("blobs")), ""),
                "audit": next((l for l in vout.splitlines() if l.startswith("audit")), ""),
            }
            if code:
                wipes[name]["stderr_tail"] = err.strip().splitlines()[-1][:160] if err else ""
        ev["wipes"] = wipes
        # The old session must not authenticate against either environment now.
        old: dict[str, int] = {}
        for name, env, port in (
            ("source", ctx.source_env(), args.api_port),
            ("restored", restored.env(), ctx.restore_port),
        ):
            probe = Api(python, env, port, ctx.tmp / f"api-probe-{name}.log")
            try:
                probe.start()
                old[name] = Client(port).request("GET", "/auth/me", cookie=cookie)[0]
            finally:
                probe.stop()
        ev["old_session_status"] = old

        ok = (
            restored.passed
            and all(c["rejected"] for c in ev["failure_cases"])
            and all(w["wipe_exit"] == 0 and w["verify_exit"] == 0 and w["verdict"] == "verdict: clean"
                    for w in wipes.values())
            and set(old.values()) == {401}
            and ev["key_copy_equals_source"]
        )
    finally:
        source_api.stop()
        # 6. Destroy the set and every temporary artefact, whatever happened.
        began = now()
        if restored is not None:
            cleanup["restored environment"] = restored.teardown()
        cleanup["backup set"] = destroy_set(set_dir) if set_dir.exists() else []
        shutil.rmtree(ctx.tmp, ignore_errors=True)
        cleanup["temporary directory"] = [str(ctx.tmp)] if ctx.tmp.exists() else []
        ev["timings_ms"]["cleanup"] = ms(began)
        ev["cleanup_leftovers"] = cleanup
        ev["backup_set_absent"] = not set_dir.exists()
        ev["backup_root_entries_after"] = sorted(p.name for p in backup_root.iterdir())
    clean = not any(cleanup.values()) and ev["backup_set_absent"]
    ev["verdict"] = "PASS" if ok and clean else "FAIL"
    return ok and clean


def failure_cases(ctx: Context, set_dir: Path, base_manifest: dict[str, Any]) -> list[dict[str, Any]]:
    """Damage a private copy of the set in one way each and require a FAILED restore.

    Where the damage would be caught by the manifest checksum alone, the manifest
    is regenerated to match, so the downstream restore checks have to catch it.
    """
    results: list[dict[str, Any]] = []
    cases = (
        ("incomplete vault archive (truncated, manifest regenerated)", "truncate_archive"),
        ("missing key copy", "drop_key"),
        ("failed database restore (truncated dump, manifest regenerated)", "truncate_dump"),
        ("missing vault archive (database-only restore)", "drop_vault"),
        ("mismatched document bytes (one blob altered, manifest regenerated)", "tamper_blob"),
    )
    for title, kind in cases:
        variant = Path(tempfile.mkdtemp(prefix="g7-variant-", dir=ctx.tmp))
        for name in ("db.dump", "vault.tar.gz", "storage.key"):
            shutil.copyfile(set_dir / name, variant / name)
        manifest = dict(base_manifest)
        if kind == "truncate_archive":
            blob = (variant / "vault.tar.gz").read_bytes()
            (variant / "vault.tar.gz").write_bytes(blob[: len(blob) // 2])
        elif kind == "drop_key":
            (variant / "storage.key").unlink()
        elif kind == "truncate_dump":
            blob = (variant / "db.dump").read_bytes()
            (variant / "db.dump").write_bytes(blob[: len(blob) // 2])
        elif kind == "drop_vault":
            (variant / "vault.tar.gz").unlink()
        elif kind == "tamper_blob":
            tar_vault(ctx.source_vault, variant / "vault.tar.gz", tamper_blob=True)
        # For drop_key and drop_vault the regenerated manifest no longer lists the
        # missing file, so a restore has to notice the absence itself.
        write_manifest(variant, manifest)
        attempt = Restored(ctx, variant, kind[:6])
        try:
            attempt.verify()
        except Drill as error:
            attempt.check("restore attempt completed", False, str(error)[:120])
        left = attempt.teardown()
        shutil.rmtree(variant, ignore_errors=True)
        results.append(
            {
                "case": title,
                "rejected": not attempt.passed,
                "reasons": attempt.failures()[:4],
                "left_behind": left,
            }
        )
    return results


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="G7 backup/restore rehearsal (native).")
    parser.add_argument("--backup-root", required=True, help="the approved drive's folder")
    parser.add_argument("--label", default="G7DRILL", help="drill invite label")
    parser.add_argument("--python", default=sys.executable, help="backend virtualenv Python")
    parser.add_argument("--api-port", type=int, default=8771)
    parser.add_argument("--restore-port", type=int, default=8772)
    parser.add_argument("--evidence-file", help="write the (secret-free) evidence JSON here")
    args = parser.parse_args(argv)
    try:
        ctx = Context(args)
    except Drill as error:
        print(f"refusing: {error}", file=sys.stderr)
        return 1
    try:
        passed = rehearse(ctx)
    except Drill as error:
        ctx.ev["verdict"] = "FAIL"
        ctx.ev["error"] = str(error)
        passed = False
    text = json.dumps(ctx.ev, indent=1, default=str)
    if args.evidence_file:
        Path(args.evidence_file).write_text(text)
    print(text)
    return 0 if passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
