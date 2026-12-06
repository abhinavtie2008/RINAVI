"""The parts of scripts/pilot_drill.py that can be tested without Docker.

The Docker orchestration is exercised by running the drill itself. What is
checked here is everything the records and the preflight depend on: the key
format, the count comparison, the multipart upload, the HTTP participant, and
above all that the records the drill renders are accepted by the preflight and
that no record can be rendered from a failed run.
"""

import base64
import importlib.util
import json
import sys
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from typing import Any

import pytest

SCRIPTS = Path(__file__).resolve().parents[3] / "scripts"


def _load(name: str) -> Any:
    spec = importlib.util.spec_from_file_location(name, SCRIPTS / f"{name}.py")
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    # dataclasses resolve string annotations through sys.modules.
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


drill = _load("pilot_drill")
preflight = _load("pilot_preflight")


def _evidence() -> Any:
    ev = drill.Evidence(
        date="2026-12-06",
        commit="abc1234",
        host="TestOS 1, Python 3.14",
        docker_version="29.0.0",
        postgres_image_id="sha256:0123456789abcd",
        rung="rung 1 - local only",
    )
    ev.passed("source stack", "up")
    counts = {table: 2 for table in drill.TABLES}
    ev.source_counts = dict(counts)
    ev.restored_counts = dict(counts)
    for name in ("database dump", "vault archive", "key file"):
        ev.sizes[name] = 100
        ev.hashes[name] = "0" * 64
    ev.timings_ms = {"pg_dump -Fc": 400}
    ev.control_status = 503
    ev.verify_before = "verdict: INCOMPLETE - surviving documents=1"
    ev.wipe_output = "removed: documents=1"
    ev.verify_after = "counts: users=0\nverdict: clean"
    return ev


def test_new_key_is_a_32_byte_key_in_the_encoding_the_app_reads() -> None:
    first, second = drill.new_key_b64(), drill.new_key_b64()
    assert first != second
    assert len(base64.b64decode(first, validate=True)) == 32


def test_diff_counts_names_every_difference() -> None:
    assert drill.diff_counts({"a": 1, "b": 2}, {"a": 1, "b": 2}) == []
    assert drill.diff_counts({"a": 1, "b": 2}, {"a": 1, "b": 3}) == ["b: source=2 restored=3"]
    assert drill.diff_counts({"a": 1}, {"a": 1, "c": 0}) == ["c: source=None restored=0"]


def test_blob_report_parsing() -> None:
    assert drill.parse_blob_report("3 True True\n") == (3, True, True)
    assert drill.parse_blob_report("3 False True") == (3, False, True)
    with pytest.raises(drill.DrillError):
        drill.parse_blob_report("Traceback ...")


def test_multipart_round_trips_the_file_bytes() -> None:
    content = b"line one\r\nline two\n\x00\xff end"
    body, content_type = drill.build_multipart("file", "doc.txt", content, "text/plain")
    assert content_type.startswith("multipart/form-data; boundary=")
    assert drill.parse_multipart(body, content_type) == [("doc.txt", content)]


def test_g7_record_is_accepted_by_the_preflight(tmp_path: Path) -> None:
    record = tmp_path / "g7.md"
    record.write_text(drill.render_g7_record(_evidence()), encoding="utf-8")
    result = preflight.check_g7_backup_drill({"RINAVI_BACKUP_DRILL_FILE": str(record)})
    assert result.verdict == "PASS", result.evidence


def test_g6_record_is_accepted_by_the_preflight(tmp_path: Path) -> None:
    record = tmp_path / "g6.md"
    record.write_text(drill.render_g6_record(_evidence()), encoding="utf-8")
    result = preflight.check_g6_wipe_rehearsal({"RINAVI_WIPE_RECORD_FILE": str(record)})
    assert result.verdict == "PASS", result.evidence


def test_g7_record_cannot_be_rendered_when_counts_differ() -> None:
    ev = _evidence()
    ev.restored_counts["documents"] = 1
    with pytest.raises(drill.DrillError, match="documents"):
        drill.render_g7_record(ev)


def test_g6_record_cannot_be_rendered_without_a_clean_verification() -> None:
    ev = _evidence()
    ev.verify_after = "verdict: INCOMPLETE - surviving documents=1"
    with pytest.raises(drill.DrillError):
        drill.render_g6_record(ev)


def test_old_gate_records_are_removed_before_a_new_run(tmp_path: Path) -> None:
    args = drill.argparse.Namespace(
        out_dir=str(tmp_path), keep=True, skip_build=True, rung="rung 1"
    )
    run = drill.Drill(args)
    for name in ("g6-wipe-record.md", "g7-backup-restore-record.md", "drill-FAILED.md"):
        (tmp_path / name).write_text("stale", encoding="utf-8")

    run.clear_previous_records()

    assert not any((tmp_path / name).exists() for name in (
        "g6-wipe-record.md",
        "g7-backup-restore-record.md",
        "drill-FAILED.md",
    ))
    run.write_failure("connection refused")
    assert not (tmp_path / "g6-wipe-record.md").exists()
    assert not (tmp_path / "g7-backup-restore-record.md").exists()


def test_preflight_requires_the_g6_clean_verdict(tmp_path: Path) -> None:
    record = tmp_path / "g6.md"
    record.write_text(
        "# Wipe verification\n\nDate: 2026-12-06\n\nwipe verification attempted\n",
        encoding="utf-8",
    )
    result = preflight.check_g6_wipe_rehearsal({"RINAVI_WIPE_RECORD_FILE": str(record)})
    assert result.verdict != "PASS"


def test_preflight_requires_a_g7_sha256(tmp_path: Path) -> None:
    record = tmp_path / "g7.md"
    record.write_text(
        "# Backup restore drill\n\nDate: 2026-12-06\n\nbackup restore key\n",
        encoding="utf-8",
    )
    result = preflight.check_g7_backup_drill({"RINAVI_BACKUP_DRILL_FILE": str(record)})
    assert result.verdict != "PASS"


def test_failure_report_is_not_a_gate_record(tmp_path: Path) -> None:
    args = drill.argparse.Namespace(
        out_dir=str(tmp_path), keep=True, skip_build=True, rung="rung 1"
    )
    run = drill.Drill(args)
    run.ev.passed("source stack", "up")
    run.write_failure("restored document differs")
    failed = tmp_path / "drill-FAILED.md"
    assert "restored document differs" in failed.read_text(encoding="utf-8")
    env = {
        "RINAVI_BACKUP_DRILL_FILE": str(failed),
        "RINAVI_WIPE_RECORD_FILE": str(failed),
    }
    assert preflight.check_g7_backup_drill(env).verdict != "PASS"
    assert preflight.check_g6_wipe_rehearsal(env).verdict != "PASS"


class _FakeApi(BaseHTTPRequestHandler):
    """Just enough of the API for the participant: sign-in, consent, upload, read."""

    store: dict[str, bytes] = {}

    def log_message(self, *args: object) -> None:
        return

    def _send(self, status: int, body: bytes = b"", cookie: str | None = None) -> None:
        self.send_response(status)
        if cookie:
            self.send_header("Set-Cookie", f"rinavi_session={cookie}; Path=/; HttpOnly")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _body(self) -> bytes:
        return self.rfile.read(int(self.headers.get("Content-Length", "0")))

    def do_POST(self) -> None:
        if self.path.endswith("/auth/dev-signin"):
            self._send(200, json.dumps({"id": "user-1"}).encode(), cookie="tok123")
        elif self.path.endswith("/consent/grants"):
            self._send(201, b"{}")
        elif self.path.endswith("/vault/documents"):
            raw = self._body()
            parts = drill.parse_multipart(raw, self.headers["Content-Type"])
            self.store["doc-1"] = parts[0][1]
            self._send(201, json.dumps({"id": "doc-1"}).encode())
        else:
            self._send(404)

    def do_GET(self) -> None:
        if "rinavi_session=tok123" not in (self.headers.get("Cookie") or ""):
            self._send(401)
        elif self.path.endswith("/auth/me"):
            self._send(200, json.dumps({"id": "user-1"}).encode())
        elif self.path.endswith("/content"):
            self._send(200, self.store["doc-1"])
        else:
            self._send(404)


def test_participant_signs_in_uploads_and_reads_back_over_http() -> None:
    server = HTTPServer(("127.0.0.1", 0), _FakeApi)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        person = drill.Participant(f"http://127.0.0.1:{server.server_port}")
        person.sign_in("drill@example.com")
        assert person.user_id == "user-1"
        assert person.session_cookie == "tok123"
        person.grant("documents.processing", "profile.storage")
        person.upload("a.txt", b"hello drill")
        assert person.document_sha == drill.sha256_bytes(b"hello drill")

        status, data = person.read_document()
        assert (status, data) == (200, b"hello drill")
        assert person.whoami("tok123")[0] == 200
        # A cookie the server does not know is refused, as after a wipe.
        assert person.whoami("stale")[0] == 401
        assert person.read_document(cookie="stale")[0] == 401
    finally:
        server.shutdown()
        server.server_close()
