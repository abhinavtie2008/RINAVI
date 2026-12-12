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
import subprocess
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
    ev.document_sha_source = "a1" * 32
    ev.document_sha_restored = "a1" * 32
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


def test_g7_record_cannot_be_rendered_when_the_document_hashes_differ() -> None:
    ev = _evidence()
    ev.document_sha_restored = "b2" * 32
    with pytest.raises(drill.DrillError, match="sha256"):
        drill.render_g7_record(ev)


def _g6(tmp_path: Path, body: str) -> Any:
    record = tmp_path / "g6.md"
    record.write_text("# Wipe rehearsal\n\nDate: 2026-12-06\n\n" + body, encoding="utf-8")
    return preflight.check_g6_wipe_rehearsal({"RINAVI_WIPE_RECORD_FILE": str(record)})


def test_g6_prose_mentioning_a_clean_verdict_is_not_the_read_back(tmp_path: Path) -> None:
    result = _g6(tmp_path, "The wipe ran; the verifier never printed verdict: clean here.\n")
    assert result.verdict == "UNKNOWN", result.evidence


def test_g6_incomplete_last_verdict_fails(tmp_path: Path) -> None:
    body = (
        "wipe verification\n\nverdict: clean\n\nlater run:\n"
        "verdict: INCOMPLETE - surviving users=1\n"
    )
    result = _g6(tmp_path, body)
    assert result.verdict == "FAIL", result.evidence


def test_g6_incomplete_before_and_clean_after_passes(tmp_path: Path) -> None:
    body = (
        "wipe verification\n\n```\nverdict: INCOMPLETE - surviving users=1\n```\n\n"
        "```\nverdict: clean\n```\n"
    )
    assert _g6(tmp_path, body).verdict == "PASS"


def _g7(tmp_path: Path, rows: str) -> Any:
    record = tmp_path / "g7.md"
    record.write_text(
        "# Backup and restore, blob key\n\nDate: 2026-12-06\n\n" + rows, encoding="utf-8"
    )
    return preflight.check_g7_backup_drill({"RINAVI_BACKUP_DRILL_FILE": str(record)})


def test_g7_matching_source_and_restored_digests_pass(tmp_path: Path) -> None:
    rows = (
        f"| Source document sha256 | {'ab' * 32} |\n"
        f"| Restored document SHA-256 | {'ab' * 32} |\n"
    )
    assert _g7(tmp_path, rows).verdict == "PASS"


def test_g7_differing_digests_fail(tmp_path: Path) -> None:
    rows = (
        f"| Source document sha256 | {'ab' * 32} |\n"
        f"| Restored document sha256 | {'cd' * 32} |\n"
    )
    assert _g7(tmp_path, rows).verdict == "FAIL"


def test_g7_a_lone_or_unpaired_digest_is_not_enough(tmp_path: Path) -> None:
    only_dump = f"| Dump sha256 | {'ab' * 32} |\n"
    only_source = f"| Source document sha256 | {'ab' * 32} |\n"
    assert _g7(tmp_path, only_dump).verdict == "UNKNOWN"
    assert _g7(tmp_path, only_source).verdict == "UNKNOWN"


def test_the_existing_evidence_documents_still_pass_the_preflight() -> None:
    evaluation = SCRIPTS.parent / "docs" / "evaluation"
    wipe = evaluation / "session-wipe-drill.md"
    backup = evaluation / "backup-restore-drill.md"
    g6 = preflight.check_g6_wipe_rehearsal({"RINAVI_WIPE_RECORD_FILE": str(wipe)})
    g7 = preflight.check_g7_backup_drill({"RINAVI_BACKUP_DRILL_FILE": str(backup)})
    assert g6.verdict == "PASS", g6.evidence
    assert g7.verdict == "PASS", g7.evidence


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


def _g7_record(tmp_path: Path, rows: list[str], *, header: str = "Date: 2026-12-06") -> Any:
    record = tmp_path / "g7.md"
    record.write_text(
        f"# Backup and restore, blob key\n\n{header}\n\n" + "\n".join(rows) + "\n",
        encoding="utf-8",
    )
    return preflight.check_g7_backup_drill({"RINAVI_BACKUP_DRILL_FILE": str(record)})


_DOC_MISMATCH = [
    f"Source document sha256: {'a' * 64}",
    f"Restored document sha256: {'b' * 64}",
]
_DUMP_MATCH = [
    f"Source database dump sha256: {'c' * 64}",
    f"Restored database dump sha256: {'c' * 64}",
]


def test_g7_matching_dump_hashes_cannot_override_mismatched_documents(tmp_path: Path) -> None:
    assert _g7_record(tmp_path, _DOC_MISMATCH).verdict == "FAIL"
    assert _g7_record(tmp_path, _DOC_MISMATCH + _DUMP_MATCH).verdict == "FAIL"


def test_g7_dump_hashes_alone_are_not_document_evidence(tmp_path: Path) -> None:
    assert _g7_record(tmp_path, _DUMP_MATCH).verdict == "UNKNOWN"


def test_g7_a_matching_pair_passes_with_dump_lines_beside_it(tmp_path: Path) -> None:
    rows = [
        f"Source document sha256: {'a' * 64}",
        f"Restored document sha256: {'a' * 64}",
        *_DUMP_MATCH,
        f"| vault archive | 10 | `{'d' * 64}` |",
    ]
    assert _g7_record(tmp_path, rows).verdict == "PASS"


def test_g7_a_second_different_digest_on_either_side_is_ambiguous(tmp_path: Path) -> None:
    rows = [
        f"Source document sha256: {'a' * 64}",
        f"Source document sha256: {'e' * 64}",
        f"Restored document sha256: {'a' * 64}",
    ]
    result = _g7_record(tmp_path, rows)

    assert result.verdict == "UNKNOWN"
    assert "more than one" in result.evidence


def test_g7_a_line_naming_both_sides_is_not_evidence(tmp_path: Path) -> None:
    rows = [f"Source document sha256 equals restored document sha256: {'a' * 64}"]

    assert _g7_record(tmp_path, rows).verdict == "UNKNOWN"


def test_g7_an_impossible_record_date_fails_even_with_matching_documents(tmp_path: Path) -> None:
    rows = [f"Source document sha256: {'a' * 64}", f"Restored document sha256: {'a' * 64}"]
    ok = "backup restore with key"

    result = _g7_record(tmp_path, [ok, *rows], header="Date: 2025-99-99")

    assert result.verdict == "FAIL"
    assert "not a calendar date" in result.evidence


def test_a_calendar_date_in_prose_does_not_replace_the_records_own_date(tmp_path: Path) -> None:
    rows = [
        "backup restore with key (next drill due 2027-01-01)",
        f"Source document sha256: {'a' * 64}",
        f"Restored document sha256: {'a' * 64}",
    ]

    result = _g7_record(tmp_path, rows, header="- **Date:** 2026-12-06")

    assert result.verdict == "PASS"
    assert "record date 2026-12-06" in result.evidence


def test_a_record_without_a_date_label_uses_its_latest_real_date(tmp_path: Path) -> None:
    record = tmp_path / "g6.md"
    record.write_text(
        "wipe verification on 2026-02-30 and again on 2026-12-06\n```\nverdict: clean\n```\n",
        encoding="utf-8",
    )

    result = preflight.check_g6_wipe_rehearsal({"RINAVI_WIPE_RECORD_FILE": str(record)})

    assert result.verdict == "PASS"
    assert "record date 2026-12-06" in result.evidence


def test_a_record_whose_only_dates_are_impossible_fails(tmp_path: Path) -> None:
    record = tmp_path / "g6.md"
    record.write_text(
        "wipe verification 2026-13-01\n```\nverdict: clean\n```\n", encoding="utf-8"
    )

    result = preflight.check_g6_wipe_rehearsal({"RINAVI_WIPE_RECORD_FILE": str(record)})

    assert result.verdict == "FAIL"

def test_a_record_appended_to_after_several_drills_uses_its_latest_date(
    tmp_path: Path,
) -> None:
    rows = [
        "backup restore with key",
        f"Source document sha256: {'a' * 64}",
        f"Restored document sha256: {'a' * 64}",
    ]

    result = _g7_record(tmp_path, rows, header="Date: 2026-06-01\n\nDate: 2026-12-06")

    assert result.verdict == "PASS"
    assert "record date 2026-12-06" in result.evidence


def test_an_impossible_date_on_any_dated_line_still_fails(tmp_path: Path) -> None:
    rows = [
        "backup restore with key",
        f"Source document sha256: {'a' * 64}",
        f"Restored document sha256: {'a' * 64}",
    ]

    result = _g7_record(tmp_path, rows, header="Date: 2026-12-06\nDate: 2027-02-30")

    assert result.verdict == "FAIL"
    assert "2027-02-30" in result.evidence


def _python(code: str) -> list[str]:
    return [sys.executable, "-c", code]


def test_a_failed_dump_leaves_the_previous_backup_untouched(tmp_path: Path) -> None:
    target = tmp_path / "db.dump"
    target.write_bytes(b"previous good backup")

    with pytest.raises(drill.DrillError):
        drill.run(
            _python("import sys; sys.stdout.buffer.write(b'half a dump'); sys.exit(3)"),
            stdout_path=target,
        )

    assert target.read_bytes() == b"previous good backup"
    assert list(tmp_path.glob("*.part")) == []


def test_a_successful_dump_replaces_the_previous_backup(tmp_path: Path) -> None:
    target = tmp_path / "db.dump"
    target.write_bytes(b"old")

    drill.run(_python("import sys; sys.stdout.buffer.write(b'new dump')"), stdout_path=target)

    assert target.read_bytes() == b"new dump"
    assert list(tmp_path.glob("*.part")) == []


def test_a_failed_command_that_is_allowed_to_fail_does_not_publish_its_output(
    tmp_path: Path,
) -> None:
    target = tmp_path / "out.bin"

    result = drill.run(
        _python("import sys; sys.stdout.buffer.write(b'partial'); sys.exit(1)"),
        stdout_path=target,
        check=False,
    )

    assert result.returncode == 1
    assert not target.exists()
    assert list(tmp_path.glob("*.part")) == []


def test_a_hung_command_is_stopped_and_leaves_the_previous_backup(tmp_path: Path) -> None:
    target = tmp_path / "db.dump"
    target.write_bytes(b"previous good backup")

    with pytest.raises(drill.DrillError, match="did not finish within"):
        drill.run(_python("import time; time.sleep(60)"), stdout_path=target, timeout=0.5)

    assert target.read_bytes() == b"previous good backup"
    assert list(tmp_path.glob("*.part")) == []


def _cleanup_drill(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, present: set[str]) -> Any:
    """A drill whose Docker calls are faked: `present` names objects that survive removal."""
    args = drill.argparse.Namespace(
        out_dir=str(tmp_path), keep=False, skip_build=True, rung="rung 1"
    )
    run = drill.Drill(args)
    run.containers = ["api-1", "db-1"]
    run.volumes = ["vol-1"]

    def fake_docker(*cmd: str, **_kwargs: Any) -> subprocess.CompletedProcess[bytes]:
        if "inspect" in cmd:
            return subprocess.CompletedProcess(list(cmd), 0 if cmd[-1] in present else 1, b"", b"")
        return subprocess.CompletedProcess(list(cmd), 1, b"", b"refused")

    monkeypatch.setattr(drill, "docker", fake_docker)
    return run


def test_cleanup_reports_nothing_when_everything_is_gone(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    run = _cleanup_drill(tmp_path, monkeypatch, present=set())

    # Every remove command "failed" above, but nothing exists any more.
    assert run.cleanup() == []


def test_cleanup_names_what_could_not_be_removed(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    run = _cleanup_drill(tmp_path, monkeypatch, present={"db-1", "vol-1"})

    assert run.cleanup() == ["container db-1", "volume vol-1"]


def test_main_exits_with_the_cleanup_status_when_leftovers_remain(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setattr(drill.shutil, "which", lambda _name: "/usr/bin/docker")
    monkeypatch.setattr(drill.Drill, "execute", lambda self: None)
    monkeypatch.setattr(drill.Drill, "write_records", lambda self: None)
    monkeypatch.setattr(drill.Drill, "cleanup", lambda self: ["volume vol-1"])

    code = drill.main(["--out-dir", str(tmp_path)])

    assert code == drill.EXIT_CLEANUP_INCOMPLETE
    assert "volume vol-1" in capsys.readouterr().err


def test_a_failed_drill_keeps_exit_one_even_when_cleanup_also_fails(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    def boom(self: Any) -> None:
        raise drill.DrillError("restore failed")

    monkeypatch.setattr(drill.shutil, "which", lambda _name: "/usr/bin/docker")
    monkeypatch.setattr(drill.Drill, "execute", boom)
    monkeypatch.setattr(drill.Drill, "cleanup", lambda self: ["network n"])

    assert drill.main(["--out-dir", str(tmp_path)]) == 1
    assert (tmp_path / "drill-FAILED.md").exists()


def test_a_container_or_volume_is_registered_before_its_create_command_runs(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A create command that times out may still have made the object; cleanup must know it."""
    args = drill.argparse.Namespace(
        out_dir=str(tmp_path), keep=False, skip_build=True, rung="rung 1"
    )
    run = drill.Drill(args)
    key_file = tmp_path / "blob.key"
    key_file.write_text("x")

    def hung(*cmd: str, **_kwargs: Any) -> subprocess.CompletedProcess[bytes]:
        if cmd[0] == "volume":  # the volume is made; the container's create command hangs
            return subprocess.CompletedProcess(list(cmd), 0, b"", b"")
        raise drill.DrillError(f"docker {cmd[0]} timed out")

    monkeypatch.setattr(drill, "docker", hung)
    with pytest.raises(drill.DrillError):
        run.start_db("db-x")
    with pytest.raises(drill.DrillError):
        run.start_api("api-x", "db-x", "vault-x", key_file)
    assert run.containers == ["db-x", "api-x"]
    assert run.volumes == ["vault-x"]
