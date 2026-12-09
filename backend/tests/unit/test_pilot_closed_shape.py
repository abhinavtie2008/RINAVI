"""scripts/pilot_closed_shape.py passes a closed stack and fails every way it can open."""

import importlib.util
import json
import sys
import threading
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[3] / "scripts" / "pilot_closed_shape.py"
CLOSED_MODE = {
    "dev_signin_enabled": False,
    "pilot_invites_enabled": True,
    "passkeys_enabled": False,
}


def _load():
    spec = importlib.util.spec_from_file_location("pilot_closed_shape", SCRIPT)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module  # dataclasses looks the module up by name
    spec.loader.exec_module(module)
    return module


@pytest.fixture(scope="module")
def shape():
    return _load()


class _Stack:
    """A fake stack: `routes` maps (method, path) to (status, body, headers)."""

    def __init__(self) -> None:
        self.routes: dict[tuple[str, str], tuple[int, bytes, dict[str, str]]] = {}
        self.seen: list[tuple[str, str]] = []
        self.close()

    def close(self) -> None:
        self.routes = {
            ("GET", "/api/v1/health"): (200, b"{}", {}),
            ("GET", "/api/v1/auth/mode"): (200, json.dumps(CLOSED_MODE).encode(), {}),
        }

    def set(self, method: str, path: str, status: int, body: bytes = b"", **headers: str) -> None:
        self.routes[(method, path)] = (status, body, headers)


@pytest.fixture
def stack() -> Iterator[tuple[_Stack, str]]:
    state = _Stack()

    class Handler(BaseHTTPRequestHandler):
        def _answer(self) -> None:
            length = int(self.headers.get("Content-Length") or 0)
            if length:
                self.rfile.read(length)
            state.seen.append((self.command, self.path))
            status, body, headers = state.routes.get((self.command, self.path), (404, b"", {}))
            self.send_response(status)
            for key, value in headers.items():
                self.send_header(key.replace("_", "-"), value)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        do_GET = do_POST = _answer  # noqa: N815

        def log_message(self, *args) -> None:  # noqa: ANN002
            pass

    server = HTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield state, f"http://127.0.0.1:{server.server_port}"
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)


def test_a_closed_stack_passes(shape, stack, capsys) -> None:
    _, base = stack

    assert shape.main([base]) == 0
    assert "Closed shape confirmed" in capsys.readouterr().out


def test_every_runbook_probe_is_sent(shape, stack) -> None:
    state, base = stack

    shape.main([base])

    assert state.seen == [
        ("GET", "/api/v1/health"),
        ("GET", "/api/v1/auth/mode"),
        ("GET", "/docs"),
        ("GET", "/openapi.json"),
        ("POST", "/api/v1/auth/dev-signin"),
    ]


@pytest.mark.parametrize(
    ("method", "path", "status", "body"),
    [
        ("GET", "/api/v1/health", 503, b""),
        (
            "GET",
            "/api/v1/auth/mode",
            200,
            json.dumps({**CLOSED_MODE, "dev_signin_enabled": True}).encode(),
        ),
        (
            "GET",
            "/api/v1/auth/mode",
            200,
            json.dumps({**CLOSED_MODE, "passkeys_enabled": True}).encode(),
        ),
        (
            "GET",
            "/api/v1/auth/mode",
            200,
            json.dumps({**CLOSED_MODE, "pilot_invites_enabled": False}).encode(),
        ),
        ("GET", "/api/v1/auth/mode", 200, b"<html>not json</html>"),
        ("GET", "/api/v1/auth/mode", 500, json.dumps(CLOSED_MODE).encode()),
        ("GET", "/docs", 200, b"swagger"),
        ("GET", "/openapi.json", 200, b"{}"),
        ("POST", "/api/v1/auth/dev-signin", 200, b"{}"),
        ("POST", "/api/v1/auth/dev-signin", 401, b"{}"),
        ("POST", "/api/v1/auth/dev-signin", 405, b""),
    ],
)
def test_each_way_of_being_open_fails(shape, stack, capsys, method, path, status, body) -> None:
    state, base = stack
    state.set(method, path, status, body)

    assert shape.main([base]) == 1
    out = capsys.readouterr().out
    assert "FAIL" in out and "NOT closed" in out


def test_a_redirect_is_a_failure_not_followed(shape, stack, capsys) -> None:
    state, base = stack
    state.set("GET", "/docs", 302, b"", Location="/api/v1/docs")

    assert shape.main([base]) == 1
    assert ("GET", "/api/v1/docs") not in state.seen
    assert "/docs -> 302" in capsys.readouterr().out


def test_an_unreachable_host_exits_two(shape, capsys) -> None:
    assert shape.main(["http://127.0.0.1:1"]) == 2
    assert "unreachable" in capsys.readouterr().out


@pytest.mark.parametrize(
    "url",
    [
        "pilot.example.org",
        "ftp://pilot.example.org",
        "https://x.org/api",
        "https://x.org/?a=1",
        "https://x.org/#f",
    ],
)
def test_a_url_that_is_not_an_origin_is_refused(shape, capsys, url) -> None:
    assert shape.main([url]) == 2
    assert capsys.readouterr().out
