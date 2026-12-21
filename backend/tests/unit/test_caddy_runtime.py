"""Run the real Caddy against infra/proxy/Caddyfile.local and probe what it does.

`scripts/check_proxy_config.py` reads the file; this runs it. It exists because the
closed-path rule once passed the text check and did nothing at runtime (a bare
`respond` is ordered after every `handle`). Needs a Caddy binary: set RINAVI_CADDY_BIN
or put `caddy` on PATH; skipped otherwise. Nothing leaves loopback: the proxy is
started on a free port with throwaway state, in front of two stub upstreams, and its
local CA is private to the test (Caddy is told not to touch any trust store).
"""

import http.client
import json
import os
import shutil
import socket
import ssl
import subprocess
import threading
import time
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[3]
CADDY = os.environ.get("RINAVI_CADDY_BIN") or shutil.which("caddy")
HOST = "rinavi.localhost"

pytestmark = pytest.mark.skipif(CADDY is None, reason="no caddy binary (set RINAVI_CADDY_BIN)")


def _tls12_context(cafile: str | None = None) -> ssl.SSLContext:
    context = ssl.create_default_context(cafile=cafile)
    context.minimum_version = ssl.TLSVersion.TLSv1_2
    return context


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


class _Echo(BaseHTTPRequestHandler):
    name = "?"

    def _reply(self) -> None:
        length = int(self.headers.get("content-length") or 0)
        if length:
            self.rfile.read(length)
        body = json.dumps(
            {
                "upstream": self.server.upstream_name,  # type: ignore[attr-defined]
                "path": self.path,
                "xff": self.headers.get("x-forwarded-for"),
                "xfp": self.headers.get("x-forwarded-proto"),
            }
        ).encode()
        self.send_response(200)
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    do_GET = do_POST = _reply

    def log_message(self, *args: object) -> None:
        pass


def _serve(name: str, port: int) -> ThreadingHTTPServer:
    server = ThreadingHTTPServer(("127.0.0.1", port), _Echo)
    server.upstream_name = name  # type: ignore[attr-defined]
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


class _Proxy:
    def __init__(self, port: int, root_pem: Path) -> None:
        self.port = port
        self.ctx = _tls12_context(cafile=str(root_pem))

    def request(
        self,
        method: str,
        path: str,
        body: bytes | None = None,
        headers: dict[str, str] | None = None,
    ) -> tuple[int, dict[str, str], dict]:
        sock = socket.create_connection(("127.0.0.1", self.port), timeout=20)
        tls = self.ctx.wrap_socket(sock, server_hostname=HOST)
        conn = http.client.HTTPSConnection(HOST, self.port, timeout=20)
        conn.sock = tls
        conn.request(method, path, body, headers or {})
        response = conn.getresponse()
        raw = response.read()
        try:
            data = json.loads(raw) if raw else {}
        except ValueError:
            data = {}
        out = (response.status, {k.lower(): v for k, v in response.getheaders()}, data)
        conn.close()
        return out


@pytest.fixture(scope="module")
def proxy(tmp_path_factory: pytest.TempPathFactory) -> Iterator[_Proxy]:
    tmp = tmp_path_factory.mktemp("caddy")
    backend_port, web_port, proxy_port = _free_port(), _free_port(), _free_port()
    servers = [_serve("backend", backend_port), _serve("web", web_port)]
    config = (REPO / "infra/proxy/Caddyfile.local").read_text()
    # Only the three addresses change: the site port and the two upstreams.
    config = config.replace("backend:8000", f"127.0.0.1:{backend_port}")
    config = config.replace("web:3000", f"127.0.0.1:{web_port}")
    config = config.replace(f"{HOST}:8443 {{", f"{HOST}:{proxy_port} {{")
    caddyfile = tmp / "Caddyfile"
    caddyfile.write_text(config)
    env = {
        "PATH": os.environ.get("PATH", ""),
        "HOME": str(tmp),
        "XDG_DATA_HOME": str(tmp / "data"),
        "XDG_CONFIG_HOME": str(tmp / "config"),
    }
    process = subprocess.Popen(
        [str(CADDY), "run", "--config", str(caddyfile), "--adapter", "caddyfile"],
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    root = tmp / "data" / "caddy" / "pki" / "authorities" / "local" / "root.crt"
    try:
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline:
            if root.exists():
                try:
                    socket.create_connection(("127.0.0.1", proxy_port), timeout=1).close()
                    break
                except OSError:
                    pass
            time.sleep(0.2)
        else:
            pytest.fail("caddy did not start")
        yield _Proxy(proxy_port, root)
    finally:
        process.terminate()
        process.wait(timeout=15)
        for server in servers:
            server.shutdown()


@pytest.mark.parametrize(
    "path", ["/docs", "/docs/oauth2-redirect", "/redoc", "/openapi.json", "/api/v1/auth/dev-signin"]
)
@pytest.mark.parametrize("method", ["GET", "POST"])
def test_closed_paths_are_refused_by_the_proxy_itself(
    proxy: _Proxy, method: str, path: str
) -> None:
    status, _, data = proxy.request(method, path, b"{}" if method == "POST" else None)

    # 404 and nothing from an upstream: the stubs answer 200 to everything.
    assert status == 404
    assert "upstream" not in data


def test_api_and_web_routes_reach_their_own_upstream(proxy: _Proxy) -> None:
    assert proxy.request("GET", "/api/v1/health")[2]["upstream"] == "backend"
    assert proxy.request("GET", "/")[2]["upstream"] == "web"
    assert proxy.request("POST", "/api/v1/vault/documents", b"x")[2]["upstream"] == "backend"


def test_a_client_cannot_choose_the_forwarded_address_or_scheme(proxy: _Proxy) -> None:
    _, _, data = proxy.request(
        "GET",
        "/api/v1/health",
        headers={"X-Forwarded-For": "203.0.113.9", "X-Forwarded-Proto": "http"},
    )

    assert data["xff"] == "127.0.0.1"
    assert data["xfp"] == "https"


@pytest.mark.parametrize(
    ("path", "size", "expected"),
    [
        ("/api/v1/profile", 1024 * 1024 + 1, 413),
        ("/", 1024 * 1024 + 1, 413),
        ("/api/v1/vault/documents", 10 * 1024 * 1024, 200),
        ("/api/v1/vault/documents", 11 * 1024 * 1024 + 1, 413),
    ],
)
def test_body_caps_hold(proxy: _Proxy, path: str, size: int, expected: int) -> None:
    status, _, _ = proxy.request("POST", path, b"\0" * size)

    assert status == expected


def test_http3_is_off_and_no_hsts_or_server_header_is_added(proxy: _Proxy) -> None:
    status, headers, _ = proxy.request("GET", "/")

    assert status == 200
    assert "alt-svc" not in headers
    assert "strict-transport-security" not in headers
    assert "server" not in headers
    assert headers["x-content-type-options"] == "nosniff"


def test_a_client_that_does_not_trust_the_local_ca_is_refused(proxy: _Proxy) -> None:
    sock = socket.create_connection(("127.0.0.1", proxy.port), timeout=20)
    with pytest.raises(ssl.SSLCertVerificationError):
        _tls12_context().wrap_socket(sock, server_hostname=HOST)


def test_only_the_local_site_name_gets_a_certificate(proxy: _Proxy) -> None:
    sock = socket.create_connection(("127.0.0.1", proxy.port), timeout=20)
    with pytest.raises(ssl.SSLError):
        proxy.ctx.wrap_socket(sock, server_hostname="other.localhost")
