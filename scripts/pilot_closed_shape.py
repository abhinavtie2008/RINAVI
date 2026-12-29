#!/usr/bin/env python3
"""Probe a running RINAVI pilot stack and confirm it has the closed shape.

Runbook section 3 lists these checks as four curl commands. This runs the same
four, plus the health endpoint, and exits non-zero when any differs.

    python scripts/pilot_closed_shape.py http://127.0.0.1:8000
    python scripts/pilot_closed_shape.py https://pilot.example.org

Pass the origin the participant uses (the proxy or tunnel hostname, no path).
The probe only reads, apart from one POST to a path that must not exist, with a
placeholder address; it never follows a redirect, because a redirect from a path
that should be a 404 is itself a failure. Standard library only.

Exit code: 0 closed as expected, 1 at least one check failed, 2 unreachable.
"""

from __future__ import annotations

import argparse
import json
import sys
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass

EXPECTED_MODE = {
    "dev_signin_enabled": False,
    "pilot_invites_enabled": True,
    "passkeys_enabled": False,
}
TIMEOUT_SECONDS = 10


class Unreachable(Exception):
    pass


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


@dataclass
class Result:
    name: str
    ok: bool
    detail: str


def _request(base: str, method: str, path: str, body: bytes | None = None) -> tuple[int, bytes]:
    request = urllib.request.Request(
        base + path,
        data=body,
        method=method,
        headers={"Content-Type": "application/json"} if body is not None else {},
    )
    opener = urllib.request.build_opener(_NoRedirect)
    try:
        with opener.open(request, timeout=TIMEOUT_SECONDS) as response:
            return response.status, response.read(65536)
    except urllib.error.HTTPError as error:
        return error.code, error.read(65536)
    except (urllib.error.URLError, TimeoutError, OSError) as error:
        raise Unreachable(f"{method} {path}: {error}") from error


def probe(base: str) -> list[Result]:
    results: list[Result] = []

    status, _ = _request(base, "GET", "/api/v1/health")
    results.append(Result("health", status == 200, f"GET /api/v1/health -> {status}"))

    status, body = _request(base, "GET", "/api/v1/auth/mode")
    try:
        mode = json.loads(body)
    except ValueError:
        mode = None
    results.append(
        Result(
            "auth mode",
            status == 200 and mode == EXPECTED_MODE,
            f"GET /api/v1/auth/mode -> {status} {mode!r}",
        )
    )

    for name, method, path, payload in (
        ("docs closed", "GET", "/docs", None),
        ("openapi closed", "GET", "/openapi.json", None),
        (
            "dev sign-in closed",
            "POST",
            "/api/v1/auth/dev-signin",
            json.dumps({"email": "citizen@example.com"}).encode(),
        ),
    ):
        status, _ = _request(base, method, path, payload)
        results.append(Result(name, status == 404, f"{method} {path} -> {status} (want 404)"))
    return results


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("base_url", help="origin only, e.g. https://pilot.example.org")
    args = parser.parse_args(argv)

    parts = urllib.parse.urlsplit(args.base_url)
    if parts.scheme not in ("http", "https") or not parts.netloc:
        print("base_url must look like http(s)://host[:port]")
        return 2
    if parts.path not in ("", "/") or parts.query or parts.fragment:
        print("base_url must be an origin only, with no path, query or fragment")
        return 2
    base = f"{parts.scheme}://{parts.netloc}"

    try:
        results = probe(base)
    except Unreachable as error:
        print(f"unreachable: {error}")
        return 2

    for result in results:
        print(f"{'PASS' if result.ok else 'FAIL'}  {result.name}: {result.detail}")
    if all(result.ok for result in results):
        print("Closed shape confirmed.")
        return 0
    print("NOT closed: do not issue invites until every line passes.")
    return 1


if __name__ == "__main__":
    sys.exit(main())
