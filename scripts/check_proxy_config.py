#!/usr/bin/env python3
"""Check that the rung-3 reverse proxy config matches the code it fronts.

    python3 scripts/check_proxy_config.py [--root DIR]

Reads the web client's request and upload timeouts, the backend's upload cap and
PDF parse limit, and `infra/proxy/Caddyfile`, and fails when the proxy would give
up before the client or the backend does, would refuse a legal upload, would let
the API or web app take a large body, would stop overwriting X-Forwarded-For, or
would be started by a workflow or the demo compose (it is prepared, not deployed).
It holds the loopback-only `infra/proxy/Caddyfile.local` (local-only HTTPS on one
operator machine) to the same numbers, and checks what is specific to it: a local CA
certificate and no ACME, no admin API, no port 80 listener, a `*.localhost` site
address on a non-default port.
Pure text parsing: it does not need Caddy, so it runs anywhere. CI separately runs
`caddy validate` for syntax. Exit 0 ok, 1 a check failed, 2 a file is unreadable.
"""

import argparse
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
# The soft parse deadline plus the grace a killable parse process is given
# (backend/app/modules/documents/pdf_worker.py HARD_GRACE_SECONDS).
PARSE_KILL_GRACE_SECONDS = 10
DURATION_UNITS = {"ms": 0.001, "s": 1, "m": 60, "h": 3600}
SIZE_UNITS = {"b": 1, "kb": 1000, "mb": 1000**2, "kib": 1024, "mib": 1024**2}
MIB = 1024 * 1024
CLOSED_PATHS = ("/docs", "/openapi.json", "/api/v1/auth/dev-signin")
PUBLIC_CADDYFILE = "infra/proxy/Caddyfile"
PUBLIC_SITE = "{$RINAVI_SITE_ADDRESS}"
LOCAL_CADDYFILE = "infra/proxy/Caddyfile.local"
LOCAL_SITE = "rinavi.localhost:8443"


def _seconds(text: str) -> float:
    match = re.fullmatch(r"(\d+(?:\.\d+)?)(ms|s|m|h)", text)
    if not match:
        raise ValueError(f"unreadable duration {text!r}")
    return float(match.group(1)) * DURATION_UNITS[match.group(2)]


def _size(text: str) -> int:
    match = re.fullmatch(r"(\d+)(b|kb|mb|kib|mib)", text, re.IGNORECASE)
    if not match:
        raise ValueError(f"unreadable size {text!r}")
    return int(match.group(1)) * SIZE_UNITS[match.group(2).lower()]


def _block(text: str, header: str) -> str:
    """The body of the first `header { ... }` block, found by brace matching."""
    pattern = re.compile(rf"^[ \t]*{re.escape(header)}[ \t]*\{{", re.MULTILINE)
    match = pattern.search(text)
    if not match:
        raise ValueError(f"no block starting {header!r}")
    depth = 1
    for index in range(match.end(), len(text)):
        depth += {"{": 1, "}": -1}.get(text[index], 0)
        if depth == 0:
            return text[match.end() : index]
    raise ValueError(f"unbalanced braces after {header!r}")


def _setting(block: str, name: str) -> str:
    match = re.search(rf"^[ \t]*{re.escape(name)}[ \t]+(\S+)[ \t]*$", block, re.MULTILINE)
    if not match:
        raise ValueError(f"{name!r} is not set")
    return match.group(1)


def _number(path: Path, name: str) -> float:
    """A numeric constant, written as digits, `_` separators and `*` products."""
    match = re.search(rf"^(?:const\s+)?{name}\s*=\s*([\d_]+(?:\s*\*\s*[\d_]+)*)", path.read_text(), re.M)
    if not match:
        raise ValueError(f"{name} not found in {path}")
    product = 1.0
    for factor in match.group(1).split("*"):
        product *= float(factor.strip().replace("_", ""))
    return product


def check(root: Path, caddyfile: str = PUBLIC_CADDYFILE, site_header: str = PUBLIC_SITE) -> list[str]:
    api_ts = root / "apps/web/src/lib/api.ts"
    request_s = _number(api_ts, "REQUEST_TIMEOUT_MS") / 1000
    upload_s = _number(api_ts, "UPLOAD_TIMEOUT_MS") / 1000
    upload_cap = int(_number(root / "backend/app/modules/vault/validation.py", "MAX_UPLOAD_BYTES"))
    parse_s = _number(root / "backend/app/modules/documents/extraction.py", "PARSE_TIMEOUT_SECONDS")
    parse_s += PARSE_KILL_GRACE_SECONDS

    caddy = (root / caddyfile).read_text()
    problems: list[str] = []

    timeouts = _block(_block(caddy, "servers"), "timeouts")
    for name in ("write", "read_body"):
        value = _seconds(_setting(timeouts, name))
        if value < upload_s:
            problems.append(f"server {name} {value:g}s is shorter than the {upload_s:g}s upload bound")

    site = _block(caddy, site_header)
    routes = {
        "upload": (_block(site, "handle @upload"), upload_s, upload_cap, upload_cap + 2 * MIB),
        "api": (_block(site, "handle /api/*"), max(request_s, parse_s), 0, MIB),
        "web": (_block(site, "handle"), request_s, 0, MIB),
    }
    for name, (body, bound, cap_min, cap_max) in routes.items():
        transport = _block(body, "transport http")
        for setting in ("response_header_timeout", "read_timeout", "write_timeout"):
            value = _seconds(_setting(transport, setting))
            if value < bound:
                problems.append(f"{name}: {setting} {value:g}s is shorter than the {bound:g}s it must outlast")
        if "header_up X-Forwarded-For {remote_host}" not in body:
            problems.append(f"{name}: X-Forwarded-For is not overwritten with the client address")
        cap = _size(_setting(_block(body, "request_body"), "max_size"))
        if not cap_min <= cap <= cap_max:
            problems.append(f"{name}: body cap {cap} is outside {cap_min}..{cap_max}")

    closed = re.search(r"^[ \t]*@closed path (.+)$", site, re.MULTILINE)
    closed_paths = closed.group(1).split() if closed else []
    problems += [f"{path} is not refused at the proxy" for path in CLOSED_PATHS if path not in closed_paths]
    # A bare `respond @closed` is ordered after every `handle` in Caddy, so the
    # catch-all `handle` would send these paths upstream (found by running Caddy,
    # not by reading the file). They need their own `handle`, ahead of the others.
    closed_handle = re.search(r"^[ \t]*handle @closed[ \t]*\{", site, re.MULTILINE)
    if not closed_handle:
        problems.append("the closed paths are not answered by a `handle @closed` block")
    else:
        if _setting(_block(site, "handle @closed"), "respond") != "404":
            problems.append("the closed paths are not answered with 404")
        first_other = re.search(r"^[ \t]*handle\b(?! @closed)", site, re.MULTILINE)
        if first_other and first_other.start() < closed_handle.start():
            problems.append("`handle @closed` comes after another `handle`: that one would win")
    if re.search(r"^[ \t]*respond @closed\b", site, re.MULTILINE):
        problems.append("a bare `respond @closed` is ordered after every `handle` and never runs")
    if "trusted_proxies" in caddy:
        problems.append("trusted_proxies would let a client-supplied X-Forwarded-For through")
    return problems


def _uncommented(text: str) -> str:
    return "\n".join(line for line in text.splitlines() if not line.lstrip().startswith("#"))


def check_local(root: Path) -> list[str]:
    """What only the loopback-only Caddyfile.local must keep true."""
    problems = check(root, LOCAL_CADDYFILE, LOCAL_SITE)
    text = _uncommented((root / LOCAL_CADDYFILE).read_text())
    site = _block(text, LOCAL_SITE)
    glob = text.split(LOCAL_SITE, 1)[0]
    if not re.search(r"^[ \t]*tls internal[ \t]*$", site, re.MULTILINE):
        problems.append("local: the site does not use `tls internal` (Caddy's local CA)")
    if not re.search(r"^[ \t]*admin off[ \t]*$", glob, re.MULTILINE):
        problems.append("local: the admin API is not turned off")
    if not re.search(r"^[ \t]*auto_https disable_redirects[ \t]*$", glob, re.MULTILINE):
        problems.append("local: the port 80 redirect listener is not disabled")
    if not re.search(r"^[ \t]*skip_install_trust[ \t]*$", glob, re.MULTILINE):
        problems.append("local: Caddy may try to install its CA into a trust store")
    for word in ("email", "acme_ca", "acme_dns", "issuer acme", "issuer zerossl", "RINAVI_SITE_ADDRESS"):
        if re.search(rf"^[ \t]*{re.escape(word)}\b", text, re.MULTILINE):
            problems.append(f"local: `{word}` would involve a public certificate authority or hostname")
    host, _, port = LOCAL_SITE.rpartition(":")
    if not host.endswith(".localhost") or port in ("80", "443"):
        problems.append(f"local: site address {LOCAL_SITE!r} is not a *.localhost host on a non-default port")
    if not re.search(r"^[ \t]*protocols h1 h2[ \t]*$", glob, re.MULTILINE):
        problems.append("local: HTTP/3 is not switched off (`protocols h1 h2`): it opens a UDP listener")
    if re.search(r"^[ \t]*(http_port|https_port|bind)\b", text, re.MULTILINE):
        problems.append("local: ports and bind addresses are set in compose, not in the Caddyfile")
    if "Strict-Transport-Security" in text:
        problems.append("local: the proxy must not add HSTS; the apps already send theirs")
    return problems


def check_nothing_starts_it(root: Path) -> list[str]:
    """Prepared, not deployed: CI may validate the overlay, never start it."""
    problems = []
    overlays = ("compose.proxy.yaml", "compose.local-https.yaml")
    for path in sorted((root / ".github" / "workflows").glob("*.y*ml")):
        for number, line in enumerate(path.read_text().splitlines(), 1):
            for overlay in overlays:
                if overlay not in line:
                    continue
                words = line.split()
                if "config" not in words or "up" in words or "run" in words:
                    problems.append(
                        f"{path.relative_to(root)}:{number} uses {overlay} outside a "
                        "config check: nothing may start the proxy"
                    )
    demo = root / "infra" / "compose" / "compose.yaml"
    if demo.exists():
        for overlay in overlays:
            if overlay in demo.read_text():
                problems.append(f"the demo compose file pulls in {overlay}")
    return problems


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0] if __doc__ else None)
    parser.add_argument("--root", type=Path, default=ROOT)
    args = parser.parse_args(argv)
    try:
        problems = check(args.root)
        problems += check_local(args.root)
        problems += check_nothing_starts_it(args.root)
    except (ValueError, OSError) as exc:
        print(f"cannot read the proxy config: {exc}")
        return 2
    for problem in problems:
        print(f"FAIL {problem}")
    if problems:
        return 1
    print(
        "Proxy configs (public and local-only) match the client timeouts, upload cap "
        "and parse limit, and nothing starts them."
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
