"""The PDF worker stops a stuck parse, caps a runaway one, and keeps secrets out.

These drive `extract_text_isolated` with stand-in child commands, so they test the
isolation itself (kill, caps, environment, output handling) without needing a PDF.
The real worker with a real PDF is covered in tests/integration.
"""

import asyncio
import json
import os
import subprocess
import sys
import time
from pathlib import Path

import pytest

from app.modules.documents import pdf_worker
from app.modules.documents.pdf_worker import (
    ParserCrashed,
    ParserError,
    extract_text_isolated,
)

posix_only = pytest.mark.skipif(os.name != "posix", reason="process groups and rlimits")


def _py(code: str) -> list[str]:
    return [sys.executable, "-c", code]


def _alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    try:
        with open(f"/proc/{pid}/stat") as handle:
            # A killed process nobody has reaped yet is a zombie: it is gone.
            return handle.read().rsplit(")", 1)[1].split()[0] != "Z"
    except OSError:
        return True


async def _assert_dead(pid: int, seconds: float = 3.0) -> None:
    for _ in range(int(seconds / 0.05)):
        if not _alive(pid):
            return
        await asyncio.sleep(0.05)
    assert not _alive(pid), f"process {pid} is still running"


def _read_if_written(path: Path) -> str:
    try:
        return path.read_text()
    except FileNotFoundError:
        return ""


async def _wait_for_file(path: Path, seconds: float = 5.0) -> str:
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        written = await asyncio.to_thread(_read_if_written, path)
        if written:
            return written
        await asyncio.sleep(0.02)
    raise AssertionError(f"{path} never appeared")


async def test_a_well_behaved_child_returns_text_and_note() -> None:
    command = _py(
        "import sys, json; n = len(sys.stdin.buffer.read());"
        "print(json.dumps({'text': f'got {n} bytes', 'note': 'page_limit_exceeded'}))"
    )

    text, note = await extract_text_isolated(b"%PDF-1.4 abc", command=command, limit_seconds=10)

    assert (text, note) == ("got 12 bytes", "page_limit_exceeded")


async def test_a_large_input_does_not_deadlock_a_child_that_replies_early() -> None:
    # The child answers without reading its stdin; writing 5 MB into a full
    # pipe must not hang the parent.
    command = _py("import json; print(json.dumps({'text': 'early', 'note': None}))")

    text, note = await extract_text_isolated(
        b"x" * 5_000_000, command=command, limit_seconds=10
    )

    assert (text, note) == ("early", None)


@posix_only
async def test_a_stuck_child_is_killed_at_the_hard_timeout(tmp_path: Path) -> None:
    pid_file = tmp_path / "pid"
    command = _py(
        f"import os, time; open({str(pid_file)!r}, 'w').write(str(os.getpid())); time.sleep(120)"
    )

    started = time.monotonic()
    text, note = await extract_text_isolated(b"x", command=command, limit_seconds=0.5)

    assert (text, note) == ("", "parse_timeout")
    assert time.monotonic() - started < 10
    await _assert_dead(int(await _wait_for_file(pid_file)))


@posix_only
async def test_the_whole_process_group_is_killed_not_just_the_child(tmp_path: Path) -> None:
    grandchild_pid = tmp_path / "grandchild"
    grandchild = tmp_path / "grandchild.py"
    grandchild.write_text(
        "import os, time\n"
        f"open({str(grandchild_pid)!r}, 'w').write(str(os.getpid()))\n"
        "time.sleep(120)\n"
    )
    child = tmp_path / "child.py"
    child.write_text(
        "import subprocess, sys, time\n"
        f"subprocess.Popen([sys.executable, {str(grandchild)!r}])\n"
        "time.sleep(120)\n"
    )

    result = await extract_text_isolated(
        b"x", command=[sys.executable, str(child)], limit_seconds=1.5
    )

    assert result == ("", "parse_timeout")
    await _assert_dead(int(await _wait_for_file(grandchild_pid)))


@posix_only
async def test_cancelling_the_request_kills_the_child(tmp_path: Path) -> None:
    pid_file = tmp_path / "pid"
    command = _py(
        f"import os, time; open({str(pid_file)!r}, 'w').write(str(os.getpid())); time.sleep(120)"
    )
    task = asyncio.create_task(
        extract_text_isolated(b"x", command=command, limit_seconds=60)
    )
    pid = int(await _wait_for_file(pid_file))

    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task

    await _assert_dead(pid)


async def test_an_exception_in_the_parser_reports_only_its_class_name() -> None:
    command = _py("import json; print(json.dumps({'error': 'PdfReadError'}))")

    with pytest.raises(ParserError) as caught:
        await extract_text_isolated(b"x", command=command, limit_seconds=10)

    assert caught.value.reported_class == "PdfReadError"


async def test_a_reported_class_name_that_is_not_a_name_is_replaced() -> None:
    command = _py("import json; print(json.dumps({'error': 'Applicant Name: Asha Devi'}))")

    with pytest.raises(ParserError) as caught:
        await extract_text_isolated(b"x", command=command, limit_seconds=10)

    assert caught.value.reported_class == "ParserError"


@pytest.mark.parametrize(
    "code",
    [
        "import sys; sys.exit(3)",
        "print('not json')",
        "print('[1, 2]')",
        "import json; print(json.dumps({'text': 5, 'note': None}))",
        "import json; print(json.dumps({'text': 'ok', 'note': 7}))",
        "print('')",
    ],
)
async def test_a_child_that_dies_or_misreports_is_a_crash(code: str) -> None:
    with pytest.raises(ParserCrashed):
        await extract_text_isolated(b"x", command=_py(code), limit_seconds=10)


async def test_output_beyond_the_cap_is_refused_and_the_child_stopped(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(pdf_worker, "OUTPUT_CAP_BYTES", 1000)
    command = _py("import sys; sys.stdout.write('a' * 100000)")

    with pytest.raises(ParserCrashed, match="too large"):
        await extract_text_isolated(b"x", command=command, limit_seconds=10)


async def test_the_child_environment_holds_no_application_secrets(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("RINAVI_STORAGE_ENCRYPTION_KEY", "super-secret-key-material")
    monkeypatch.setenv("RINAVI_DATABASE_URL", "postgresql://user:hunter2@db/rinavi")
    monkeypatch.setenv("SOME_API_TOKEN", "token-value")
    command = _py(
        "import json, os; print(json.dumps({'text': json.dumps(dict(os.environ)), 'note': None}))"
    )

    text, _ = await extract_text_isolated(b"x", command=command, limit_seconds=10)
    seen = json.loads(text)

    assert "hunter2" not in text and "super-secret" not in text and "token-value" not in text
    assert not any(name.startswith("RINAVI_") for name in seen)
    assert seen["PYTHONPATH"] == str(pdf_worker._BACKEND_DIR)


@posix_only
async def test_the_memory_cap_ends_a_child_that_allocates_without_bound() -> None:
    # Same limit code the real worker runs, then an allocation far above it.
    command = _py(
        "from app.modules.documents import pdf_worker as w;"
        "w._apply_limits(256, 30); b = bytearray(2 * 1024 * 1024 * 1024);"
        "import json; print(json.dumps({'text': 'survived', 'note': None}))"
    )

    with pytest.raises(ParserCrashed):
        await extract_text_isolated(b"x", command=command, limit_seconds=20)


@posix_only
async def test_the_cap_does_not_stop_a_child_that_stays_inside_it() -> None:
    command = _py(
        "from app.modules.documents import pdf_worker as w;"
        "w._apply_limits(512, 30); b = bytearray(32 * 1024 * 1024);"
        "import json; print(json.dumps({'text': 'fine', 'note': None}))"
    )

    text, note = await extract_text_isolated(b"x", command=command, limit_seconds=20)

    assert (text, note) == ("fine", None)


def test_the_worker_command_passes_the_memory_and_cpu_caps() -> None:
    command = pdf_worker.worker_command(512, 25.9)

    assert command[1:] == ["-m", "app.modules.documents.pdf_worker", "512", "25"]


def test_hard_timeout_is_longer_than_the_soft_deadline() -> None:
    from app.modules.documents import extraction

    assert pdf_worker.hard_timeout_seconds() > extraction.PARSE_TIMEOUT_SECONDS

def test_the_cpu_limit_outlasts_the_wall_timeout() -> None:
    command = pdf_worker.worker_command(512)

    # A CPU-bound child must be killed by the wall clock (and reported as a
    # timeout), not by SIGXCPU first, which would read as a crash.
    assert float(command[-1]) > pdf_worker.hard_timeout_seconds()
    assert pdf_worker.PARSE_FALLBACK_CPU_SECONDS > pdf_worker.hard_timeout_seconds()


def test_the_windows_kill_takes_the_process_tree(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[list[str]] = []

    def fake_run(args: list[str], **_kwargs: object) -> subprocess.CompletedProcess:
        calls.append(args)
        return subprocess.CompletedProcess(args, 0)

    monkeypatch.setattr(pdf_worker.subprocess, "run", fake_run)

    pdf_worker._taskkill_tree(4321)

    assert calls == [["taskkill", "/F", "/T", "/PID", "4321"]]


def test_the_windows_branch_kills_the_tree_and_the_child(monkeypatch: pytest.MonkeyPatch) -> None:
    killed: list[int] = []
    child_killed: list[bool] = []

    class FakeProc:
        pid = 9876

        def kill(self) -> None:
            child_killed.append(True)

    monkeypatch.setattr(pdf_worker.os, "name", "nt")
    monkeypatch.setattr(pdf_worker, "_taskkill_tree", killed.append)

    pdf_worker._kill(FakeProc())  # type: ignore[arg-type]

    assert killed == [9876]
    assert child_killed == [True]


async def test_the_parse_limit_bounds_children_running_at_once(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    state = {"running": 0, "peak": 0}

    async def fake_parse(
        _data: bytes, *, memory_mb: int, limit: float, command: list[str] | None
    ) -> tuple[str, str | None]:
        state["running"] += 1
        state["peak"] = max(state["peak"], state["running"])
        try:
            await asyncio.sleep(0.05)
            return "", None
        finally:
            state["running"] -= 1

    monkeypatch.setattr(pdf_worker, "_parse_in_child", fake_parse)

    results = await asyncio.gather(
        *(extract_text_isolated(b"x", max_concurrent=2) for _ in range(6))
    )

    assert results == [("", None)] * 6
    assert state["peak"] == 2
