"""The rung-3 proxy config stays consistent with the client, the cap and the parse limit."""

import importlib.util
import shutil
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[3]
FILES = (
    "infra/proxy/Caddyfile",
    "infra/proxy/Caddyfile.local",
    "apps/web/src/lib/api.ts",
    "backend/app/modules/vault/validation.py",
    "backend/app/modules/documents/extraction.py",
)


CADDY = "infra/proxy/Caddyfile"
LOCAL = "infra/proxy/Caddyfile.local"
API_TS = "apps/web/src/lib/api.ts"
VALIDATION = "backend/app/modules/vault/validation.py"
EXTRACTION = "backend/app/modules/documents/extraction.py"


def _script():
    spec = importlib.util.spec_from_file_location(
        "check_proxy_config", REPO / "scripts" / "check_proxy_config.py"
    )
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def tree(tmp_path: Path) -> Path:
    for relative in FILES:
        target = tmp_path / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(REPO / relative, target)
    return tmp_path


def _edit(root: Path, relative: str, old: str, new: str, *, count: int = 1) -> None:
    path = root / relative
    text = path.read_text()
    assert text.count(old) == count, (old, text.count(old))
    path.write_text(text.replace(old, new))


def test_the_committed_config_passes() -> None:
    assert _script().check(REPO) == []


@pytest.mark.parametrize(
    ("relative", "old", "new", "count", "expect"),
    [
        # The proxy gives up before the client does.
        (
            CADDY,
            "response_header_timeout 125s",
            "response_header_timeout 60s",
            1,
            "upload: response_header_timeout",
        ),
        (CADDY, "read_timeout 35s", "read_timeout 20s", 2, "read_timeout"),
        (CADDY, "write 130s", "write 100s", 1, "server write"),
        (CADDY, "read_body 120s", "read_body 60s", 1, "server read_body"),
        # ...or the client's bound grows and the proxy does not follow.
        (API_TS, "UPLOAD_TIMEOUT_MS = 120_000", "UPLOAD_TIMEOUT_MS = 300_000", 1, "upload bound"),
        (
            API_TS,
            "REQUEST_TIMEOUT_MS = 30_000",
            "REQUEST_TIMEOUT_MS = 90_000",
            1,
            "web: response_header_timeout",
        ),
        # The proxy would refuse a legal upload, or accept a huge body elsewhere.
        (CADDY, "max_size 11MiB", "max_size 5MiB", 1, "upload: body cap"),
        (CADDY, "max_size 1MiB", "max_size 50MiB", 2, "body cap"),
        (VALIDATION, "10 * 1024 * 1024", "20 * 1024 * 1024", 1, "upload: body cap"),
        # The backend's parse limit grows past the proxy's wait.
        (
            EXTRACTION,
            "PARSE_TIMEOUT_SECONDS = 20.0",
            "PARSE_TIMEOUT_SECONDS = 60.0",
            1,
            "api: response_header_timeout",
        ),
        # Client address handling.
        (
            CADDY,
            "header_up X-Forwarded-For {remote_host}",
            "header_up X-Real-IP {remote_host}",
            3,
            "X-Forwarded-For is not overwritten",
        ),
        (
            CADDY,
            "\tservers {",
            "\ttrusted_proxies static private_ranges\n\tservers {",
            1,
            "trusted_proxies",
        ),
        # Paths that must stay closed.
        (CADDY, " /openapi.json", "", 1, "/openapi.json is not refused"),
        (CADDY, " /api/v1/auth/dev-signin", "", 1, "dev-signin is not refused"),
        (CADDY, "\t\trespond 404\n", "\t\trespond 200\n", 1, "404"),
        # A bare `respond` is ordered after every `handle`: it never runs.
        (
            CADDY,
            "\thandle @closed {\n\t\trespond 404\n\t}\n",
            "\trespond @closed 404\n",
            1,
            "handle @closed",
        ),
        (
            CADDY,
            "\thandle @closed {\n\t\trespond 404\n\t}\n",
            "",
            1,
            "handle @closed",
        ),
    ],
)
def test_drift_is_caught(
    tree: Path, relative: str, old: str, new: str, count: int, expect: str
) -> None:
    _edit(tree, relative, old, new, count=count)

    problems = _script().check(tree)

    assert any(expect in problem for problem in problems), problems


def test_an_unreadable_file_is_exit_two(tree: Path, capsys: pytest.CaptureFixture[str]) -> None:
    (tree / "infra/proxy/Caddyfile").unlink()

    assert _script().main(["--root", str(tree)]) == 2
    assert "cannot read" in capsys.readouterr().out


def test_main_exits_one_on_a_failure_and_zero_on_a_pass(tree: Path) -> None:
    assert _script().main(["--root", str(tree)]) == 0
    _edit(tree, CADDY, "write 130s", "write 100s")
    assert _script().main(["--root", str(tree)]) == 1


def test_nothing_starts_the_proxy() -> None:
    assert _script().check_nothing_starts_it(REPO) == []


def _workflow(root: Path, line: str) -> None:
    directory = root / ".github" / "workflows"
    directory.mkdir(parents=True, exist_ok=True)
    (directory / "ci.yml").write_text(line + "\n")


def test_a_workflow_that_validates_the_proxy_is_allowed(tmp_path: Path) -> None:
    _workflow(
        tmp_path,
        "run: docker compose -f compose.yaml -f compose.proxy.yaml config --quiet",
    )

    assert _script().check_nothing_starts_it(tmp_path) == []


def test_a_workflow_that_starts_the_proxy_is_caught(tmp_path: Path) -> None:
    _workflow(
        tmp_path,
        "run: docker compose -f compose.yaml -f compose.proxy.yaml up -d proxy",
    )

    assert any("nothing may start" in p for p in _script().check_nothing_starts_it(tmp_path))


def test_a_demo_that_includes_the_proxy_is_caught(tmp_path: Path) -> None:
    compose = tmp_path / "infra" / "compose"
    compose.mkdir(parents=True)
    (compose / "compose.yaml").write_text("include:\n  - compose.proxy.yaml\n")

    assert any("demo compose" in p for p in _script().check_nothing_starts_it(tmp_path))


def test_the_committed_local_config_passes() -> None:
    assert _script().check_local(REPO) == []


@pytest.mark.parametrize(
    ("old", "new", "count", "expect"),
    [
        # The loopback-only file is held to the same numbers as the public one.
        (
            "response_header_timeout 125s",
            "response_header_timeout 60s",
            1,
            "upload: response_header_timeout",
        ),
        ("read_timeout 35s", "read_timeout 20s", 2, "read_timeout"),
        ("write 130s", "write 100s", 1, "server write"),
        ("max_size 11MiB", "max_size 5MiB", 1, "upload: body cap"),
        (
            "header_up X-Forwarded-For {remote_host}",
            "header_up X-Real-IP {remote_host}",
            3,
            "X-Forwarded-For",
        ),
        (" /openapi.json", "", 1, "/openapi.json is not refused"),
        ("\t\trespond 404\n", "\t\trespond 200\n", 1, "404"),
        (
            "\thandle @closed {\n\t\trespond 404\n\t}\n",
            "\trespond @closed 404\n",
            1,
            "handle @closed",
        ),
        # ...and to what makes it local-only.
        ("\ttls internal\n", "", 1, "tls internal"),
        ("\tadmin off\n", "", 1, "admin API"),
        ("\tauto_https disable_redirects\n", "", 1, "port 80"),
        ("\tskip_install_trust\n", "", 1, "trust store"),
        ("\t\tprotocols h1 h2\n", "", 1, "HTTP/3"),
        ("\tservers {", "\temail ops@example.test\n\tservers {", 1, "`email`"),
        ("\tservers {", "\tacme_ca https://acme.example.test/dir\n\tservers {", 1, "`acme_ca`"),
        ("\tservers {", "\thttps_port 443\n\tservers {", 1, "ports and bind"),
        ("rinavi.localhost:8443 {", "pilot.example.in {", 1, "no block starting"),
        ("-Server\n", '-Server\n\t\t?Strict-Transport-Security "max-age=1"\n', 1, "HSTS"),
    ],
)
def test_local_drift_is_caught(tree: Path, old: str, new: str, count: int, expect: str) -> None:
    _edit(tree, LOCAL, old, new, count=count)

    try:
        problems = _script().check_local(tree)
    except ValueError as exc:
        problems = [str(exc)]

    assert any(expect in problem for problem in problems), problems


@pytest.mark.parametrize("overlay", ["compose.proxy.yaml", "compose.local-https.yaml"])
def test_a_workflow_that_starts_either_overlay_is_caught(tmp_path: Path, overlay: str) -> None:
    _workflow(tmp_path, f"run: docker compose -f compose.yaml -f {overlay} up -d proxy")

    assert any(overlay in p for p in _script().check_nothing_starts_it(tmp_path))


def test_a_workflow_that_validates_the_local_overlay_is_allowed(tmp_path: Path) -> None:
    _workflow(
        tmp_path,
        "run: docker compose -f compose.pilot.yaml -f compose.local-https.yaml config --quiet",
    )

    assert _script().check_nothing_starts_it(tmp_path) == []


def test_a_demo_that_includes_the_local_overlay_is_caught(tmp_path: Path) -> None:
    compose = tmp_path / "infra" / "compose"
    compose.mkdir(parents=True)
    (compose / "compose.yaml").write_text("include:\n  - compose.local-https.yaml\n")

    assert any("local-https" in p for p in _script().check_nothing_starts_it(tmp_path))
