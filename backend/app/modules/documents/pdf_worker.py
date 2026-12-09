"""PDF text extraction in a child process that can be killed.

pypdf cannot be interrupted mid-page, so a thread running it cannot be stopped:
one hostile page can hold a worker (and its memory) long after the request
gave up. Here the parse runs in its own Python process instead:

* the parent waits at most `HARD_TIMEOUT_SECONDS` and then kills the child:
  the whole process group on POSIX, and the process tree via `taskkill` on
  Windows, so a stuck parse is stopped rather than abandoned;
* where `resource` exists (Linux, which is where the image runs) the child
  sets an address-space cap and a CPU cap before it imports the parser, so a
  document that tries to allocate without bound ends the child, not the host;
* the child gets a scrubbed environment (no database URL, no storage key, no
  session secrets) and its stderr is discarded, because parser errors can
  quote untrusted document text;
* the parent reads at most `OUTPUT_CAP_BYTES` back.

The soft between-pages deadline inside `extract_text_from_pdf` stays: a
legitimately slow document still returns the text read so far with a
`parse_timeout` note. The hard kill only decides the case the soft deadline
cannot, a single page that never finishes; that case returns no text and the
same `parse_timeout` note, so the citizen sees one message for both.

Run as `python -m app.modules.documents.pdf_worker`: PDF bytes on stdin, one
JSON object on stdout, `{"text": str, "note": str | null}` or `{"error":
"<ExceptionClass>"}`.
"""

import asyncio
import contextlib
import json
import os
import re
import signal
import subprocess
import sys
from pathlib import Path
from weakref import WeakKeyDictionary

HARD_GRACE_SECONDS = 10.0
# The CPU limit must outlast the wall-clock kill, or a CPU-bound parse dies by
# SIGXCPU first and is reported as a crash where the citizen should see a timeout.
CPU_GRACE_SECONDS = 5.0
PARSE_FALLBACK_CPU_SECONDS = 35.0  # only when the parent passes none; > hard timeout
# The text limit is 2 million characters; JSON escaping and non-ASCII text can
# multiply that, so the cap is generous but still bounded.
OUTPUT_CAP_BYTES = 32 * 1024 * 1024
DEFAULT_MEMORY_MB = 1024

_BACKEND_DIR = Path(__file__).resolve().parents[3]
_CLASS_NAME = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,60}$")
_PASSTHROUGH_ENV = ("PATH", "LANG", "LC_ALL", "SYSTEMROOT", "TEMP", "TMP")


class ParserError(RuntimeError):
    """The parser raised inside the child. `reported_class` is its class name."""

    def __init__(self, reported_class: str) -> None:
        super().__init__(reported_class)
        self.reported_class = reported_class


class ParserCrashed(RuntimeError):
    """The child died, printed nothing usable, or printed too much."""

    reported_class = "ParserCrashed"


def hard_timeout_seconds() -> float:
    from app.modules.documents import extraction

    return extraction.PARSE_TIMEOUT_SECONDS + HARD_GRACE_SECONDS


def worker_command(memory_mb: int, cpu_seconds: float | None = None) -> list[str]:
    cpu = hard_timeout_seconds() + CPU_GRACE_SECONDS if cpu_seconds is None else cpu_seconds
    return [
        sys.executable,
        "-m",
        "app.modules.documents.pdf_worker",
        str(memory_mb),
        str(int(cpu)),
    ]


def _child_env() -> dict[str, str]:
    env = {name: os.environ[name] for name in _PASSTHROUGH_ENV if name in os.environ}
    env["PYTHONPATH"] = str(_BACKEND_DIR)
    return env


def _taskkill_tree(pid: int) -> None:
    """Kill a Windows process and its descendants (`/T`), best effort."""
    subprocess.run(
        ["taskkill", "/F", "/T", "/PID", str(pid)],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        timeout=10,
        check=False,
    )


def _kill(proc: asyncio.subprocess.Process) -> None:
    if os.name == "posix":
        try:
            # The child leads its own session (start_new_session), so this
            # reaches anything it spawned too.
            os.killpg(proc.pid, signal.SIGKILL)
            return
        except (ProcessLookupError, PermissionError):
            pass  # not a group leader after all: fall back to the child alone
    elif os.name == "nt":
        # Windows has no killable process group: take the tree explicitly,
        # then the direct child in case taskkill is missing or too late.
        with contextlib.suppress(OSError, subprocess.SubprocessError):
            _taskkill_tree(proc.pid)
    with contextlib.suppress(ProcessLookupError):
        proc.kill()


async def _exchange(proc: asyncio.subprocess.Process, data: bytes) -> bytes:
    stdin, stdout = proc.stdin, proc.stdout
    assert stdin is not None and stdout is not None

    async def feed() -> None:
        with contextlib.suppress(BrokenPipeError, ConnectionResetError):
            stdin.write(data)
            await stdin.drain()
        with contextlib.suppress(BrokenPipeError, ConnectionResetError, OSError):
            stdin.close()

    feeder = asyncio.create_task(feed())
    try:
        chunks: list[bytes] = []
        size = 0
        while chunk := await stdout.read(65536):
            size += len(chunk)
            if size > OUTPUT_CAP_BYTES:
                raise ParserCrashed("output too large")
            chunks.append(chunk)
        await proc.wait()
        return b"".join(chunks)
    finally:
        feeder.cancel()
        with contextlib.suppress(asyncio.CancelledError, Exception):
            await feeder


def _decode(output: bytes, returncode: int | None) -> tuple[str, str | None]:
    if returncode != 0:
        raise ParserCrashed(f"exit {returncode}")
    try:
        payload = json.loads(output)
    except ValueError as exc:
        raise ParserCrashed("unreadable output") from exc
    if not isinstance(payload, dict):
        raise ParserCrashed("unreadable output")
    error = payload.get("error")
    if isinstance(error, str):
        raise ParserError(error if _CLASS_NAME.match(error) else "ParserError")
    text, note = payload.get("text"), payload.get("note")
    if not isinstance(text, str) or not (note is None or isinstance(note, str)):
        raise ParserCrashed("unreadable output")
    return text, note


# One semaphore per event loop and limit. Keying by loop keeps a suite that
# builds a new loop per test from reusing one bound to a closed loop.
_SEMAPHORES: WeakKeyDictionary[
    asyncio.AbstractEventLoop, tuple[int, asyncio.Semaphore]
] = WeakKeyDictionary()


def _semaphore(limit: int) -> asyncio.Semaphore:
    loop = asyncio.get_running_loop()
    current = _SEMAPHORES.get(loop)
    if current is None or current[0] != limit:
        current = (limit, asyncio.Semaphore(limit))
        _SEMAPHORES[loop] = current
    return current[1]


async def _parse_in_child(
    data: bytes,
    *,
    memory_mb: int,
    limit: float,
    command: list[str] | None,
) -> tuple[str, str | None]:
    proc = await asyncio.create_subprocess_exec(
        *(command or worker_command(memory_mb)),
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.DEVNULL,
        cwd=_BACKEND_DIR,
        env=_child_env(),
        start_new_session=os.name == "posix",
    )
    try:
        output = await asyncio.wait_for(_exchange(proc, data), timeout=limit)
    except TimeoutError:
        _kill(proc)
        await proc.wait()
        return "", "parse_timeout"
    except BaseException:
        # Cancelled (the client went away) or the output was refused: either
        # way the child must not outlive the request.
        _kill(proc)
        await proc.wait()
        raise
    return _decode(output, proc.returncode)


async def extract_text_isolated(
    data: bytes,
    *,
    memory_mb: int = DEFAULT_MEMORY_MB,
    limit_seconds: float | None = None,
    command: list[str] | None = None,
    max_concurrent: int | None = None,
) -> tuple[str, str | None]:
    """Parse a PDF in a child process; same result shape as `extract_text_from_pdf`.

    A parse that outlasts the hard timeout is killed and reported as
    ``("", "parse_timeout")``. `ParserError` (the parser raised) and
    `ParserCrashed` (the child died or misbehaved) carry the class name the
    pipeline stores in the document's note.

    With `max_concurrent` set, at most that many children run at once; the
    hard timeout starts when a slot is taken, not while the parse is queued.
    """
    limit = hard_timeout_seconds() if limit_seconds is None else limit_seconds
    if max_concurrent is None:
        return await _parse_in_child(
            data, memory_mb=memory_mb, limit=limit, command=command
        )
    async with _semaphore(max(1, max_concurrent)):
        return await _parse_in_child(
            data, memory_mb=memory_mb, limit=limit, command=command
        )


# --------------------------------------------------------------------------
# Child side
# --------------------------------------------------------------------------


def _apply_limits(memory_mb: int, cpu_seconds: int) -> None:
    try:
        import resource
    except ImportError:  # Windows: no rlimits; the parent's kill still applies
        return
    limit = memory_mb * 1024 * 1024
    resource.setrlimit(resource.RLIMIT_AS, (limit, limit))
    resource.setrlimit(resource.RLIMIT_CPU, (cpu_seconds, cpu_seconds))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))


def main(argv: list[str]) -> int:
    memory_mb = int(argv[1]) if len(argv) > 1 else DEFAULT_MEMORY_MB
    cpu_seconds = int(argv[2]) if len(argv) > 2 else int(PARSE_FALLBACK_CPU_SECONDS)
    _apply_limits(memory_mb, cpu_seconds)
    data = sys.stdin.buffer.read()
    try:
        # Imported after the limits are set, so the parser's own allocations
        # are inside them.
        from app.modules.documents.extraction import extract_text_from_pdf

        text, note = extract_text_from_pdf(data)
        result: dict[str, object] = {"text": text, "note": note}
    except Exception as exc:
        # The class only: parser messages can embed untrusted document text.
        result = {"error": exc.__class__.__name__}
    sys.stdout.write(json.dumps(result))
    sys.stdout.flush()
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
