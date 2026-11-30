#!/usr/bin/env python3
"""Pilot preflight check for RINAVI (runbook §3 gates G1–G11).

Standard library only. Reads configuration from environment variables (never
secrets in argv) and is strictly read-only: no writes, no deletes, no session
creation. Prompts the owner interactively for judgement-call gates (G1, G2, G8,
G11) when attached to a TTY, or marks them UNKNOWN in non-interactive runs.

Exit code:
    0 when every gate is PASS or N/A, 1 when any gate is FAIL, and 2 when
    nothing failed but at least one gate is still UNKNOWN (owner attestation or
    an unset input). 2 is not success: a run that ends in 2 has not cleared the
    gates it could not check, and the owner decides whether the session runs.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import ssl
import sys
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

VALID_ENVIRONMENTS = frozenset({"development", "test", "production"})
TRUTHY_VALUES = frozenset({"1", "true", "yes", "on"})
ISO_DATE_RE = re.compile(r"\b\d{4}-\d{2}-\d{2}\b")


@dataclass(frozen=True)
class GateResult:
    """Verdict and single-line evidence for one runbook gate."""

    gate: str
    description: str
    verdict: str  # PASS | FAIL | UNKNOWN | N/A
    evidence: str


def _is_truthy(raw: str | None) -> bool:
    return raw is not None and raw.strip().lower() in TRUTHY_VALUES


def _prompt_owner(
    gate: str,
    question: str,
    *,
    interactive: bool,
    input_fn: Callable[[str], str] = input,
) -> GateResult:
    """Prompt the owner for an attestation gate; never infer PASS."""
    if not interactive:
        return GateResult(
            gate=gate,
            description=question,
            verdict="UNKNOWN",
            evidence="non-interactive run; owner attestation required before session",
        )

    prompt = f"[{gate}] {question} — verdict [p]ass / [f]ail / [u]nknown (default u): "
    try:
        answer = input_fn(prompt).strip().lower()
    except EOFError:
        answer = ""

    if answer in {"p", "pass", "y", "yes"}:
        try:
            note = input_fn(f"[{gate}] Brief evidence/reference (optional): ").strip()
        except EOFError:
            note = ""
        evidence = f"owner attested PASS ({note})" if note else "owner attested PASS"
        return GateResult(gate=gate, description=question, verdict="PASS", evidence=evidence)

    if answer in {"f", "fail", "n", "no"}:
        try:
            note = input_fn(f"[{gate}] Reason for FAIL (optional): ").strip()
        except EOFError:
            note = ""
        evidence = f"owner attested FAIL ({note})" if note else "owner attested FAIL"
        return GateResult(gate=gate, description=question, verdict="FAIL", evidence=evidence)

    return GateResult(
        gate=gate,
        description=question,
        verdict="UNKNOWN",
        evidence="owner left gate unconfirmed (UNKNOWN)",
    )


def _resolve_health_url(env: dict[str, str]) -> str | None:
    explicit = env.get("RINAVI_HEALTH_URL", "").strip()
    if explicit:
        return explicit
    api_url = env.get("RINAVI_API_URL", "").strip()
    if api_url:
        return api_url.rstrip("/") + "/api/v1/health"
    return None


def check_g3_health(env: dict[str, str]) -> GateResult:
    """G3: Host deployed, TLS at the proxy, one worker (fetch health over https)."""
    desc = "Host deployed, TLS at proxy, one worker"
    url = _resolve_health_url(env)
    if not url:
        return GateResult(
            gate="G3",
            description=desc,
            verdict="UNKNOWN",
            evidence="RINAVI_HEALTH_URL / RINAVI_API_URL not set; health endpoint not checked",
        )

    parsed = urllib.parse.urlparse(url)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        return GateResult(
            gate="G3",
            description=desc,
            verdict="FAIL",
            evidence=f"invalid health URL scheme or host: {url}",
        )

    environment = env.get("RINAVI_ENVIRONMENT", "").strip()
    if parsed.scheme != "https" and environment == "production":
        return GateResult(
            gate="G3",
            description=desc,
            verdict="FAIL",
            evidence=f"production health check must use https://, got {url}",
        )

    workers = env.get("RINAVI_WORKERS", "").strip()
    if workers and workers != "1":
        return GateResult(
            gate="G3",
            description=desc,
            verdict="FAIL",
            evidence=f"RINAVI_WORKERS={workers!r}; single worker (1) is required",
        )

    req = urllib.request.Request(url, method="GET")
    context = ssl.create_default_context() if parsed.scheme == "https" else None
    try:
        with urllib.request.urlopen(req, timeout=10, context=context) as resp:
            status_code = resp.status
            body = resp.read().decode("utf-8", errors="replace")
    except urllib.error.HTTPError as exc:
        return GateResult(
            gate="G3",
            description=desc,
            verdict="FAIL",
            evidence=f"GET {url} returned HTTP {exc.code}",
        )
    except (urllib.error.URLError, ssl.SSLError, TimeoutError, OSError) as exc:
        return GateResult(
            gate="G3",
            description=desc,
            verdict="FAIL",
            evidence=f"GET {url} failed: {exc}",
        )

    if status_code != 200:
        return GateResult(
            gate="G3",
            description=desc,
            verdict="FAIL",
            evidence=f"GET {url} returned HTTP {status_code}, expected 200",
        )

    try:
        payload = json.loads(body)
    except json.JSONDecodeError:
        return GateResult(
            gate="G3",
            description=desc,
            verdict="FAIL",
            evidence=f"GET {url} returned HTTP 200 with non-JSON body",
        )

    if payload != {"status": "ok"}:
        return GateResult(
            gate="G3",
            description=desc,
            verdict="FAIL",
            evidence=f"GET {url} returned unexpected JSON {payload!r}",
        )

    if parsed.scheme != "https":
        return GateResult(
            gate="G3",
            description=desc,
            verdict="UNKNOWN",
            evidence=f"GET {url} -> 200 ok, but HTTP only (no TLS); hosted pilot requires https://",
        )

    if workers == "1":
        return GateResult(
            gate="G3",
            description=desc,
            verdict="PASS",
            evidence=f"GET {url} -> 200 {payload!r} over verified TLS; RINAVI_WORKERS=1",
        )

    return GateResult(
        gate="G3",
        description=desc,
        verdict="UNKNOWN",
        evidence=f"GET {url} -> 200 {payload!r} over TLS, but RINAVI_WORKERS is unset (single worker unconfirmed)",
    )


def check_g4_pilot_signin(env: dict[str, str]) -> GateResult:
    """G4: Invite-only pilot sign-in (#103) verified off-network on non-facilitator device."""
    desc = "Pilot sign-in mode (#103) verified off-network"
    environment = env.get("RINAVI_ENVIRONMENT", "").strip()
    if environment == "production" and _is_truthy(env.get("RINAVI_DEV_SIGNIN_ENABLED")):
        return GateResult(
            gate="G4",
            description=desc,
            verdict="FAIL",
            evidence="RINAVI_DEV_SIGNIN_ENABLED is true in production; dev sign-in bypass is forbidden",
        )

    # Per D10 and runbook §3: G4 remains UNKNOWN until #103 is built and manually
    # verified off-network on a device that is not the facilitator's.
    return GateResult(
        gate="G4",
        description=desc,
        verdict="UNKNOWN",
        evidence="UNKNOWN until #103 is built and verified off-network on a non-facilitator device",
    )


def check_g5_storage_and_env(env: dict[str, str]) -> GateResult:
    """G5: Storage dir known, environment valid, one worker, single-process rate limit."""
    desc = "Storage dir, environment, one worker, rate limit"
    environment = env.get("RINAVI_ENVIRONMENT", "").strip()
    if not environment:
        return GateResult(
            gate="G5",
            description=desc,
            verdict="UNKNOWN",
            evidence="RINAVI_ENVIRONMENT is not set (expected development, test, or production)",
        )
    if environment not in VALID_ENVIRONMENTS:
        return GateResult(
            gate="G5",
            description=desc,
            verdict="FAIL",
            evidence=f"invalid RINAVI_ENVIRONMENT={environment!r}; expected development, test, or production",
        )

    workers = env.get("RINAVI_WORKERS", "").strip()
    if workers and workers != "1":
        return GateResult(
            gate="G5",
            description=desc,
            verdict="FAIL",
            evidence=f"RINAVI_WORKERS={workers!r}; single-process memory:// rate limiter requires 1 worker",
        )

    storage_dir_raw = env.get("RINAVI_STORAGE_DIR", "").strip()
    if not storage_dir_raw:
        return GateResult(
            gate="G5",
            description=desc,
            verdict="UNKNOWN",
            evidence=f"RINAVI_ENVIRONMENT={environment}, but RINAVI_STORAGE_DIR is not set",
        )

    storage_dir = Path(storage_dir_raw)
    if not storage_dir.exists() or not storage_dir.is_dir():
        return GateResult(
            gate="G5",
            description=desc,
            verdict="FAIL",
            evidence=f"RINAVI_STORAGE_DIR missing or not a directory: {storage_dir}",
        )

    rate_limit_uri = env.get("RINAVI_RATE_LIMIT_STORAGE_URI", "memory://").strip() or "memory://"
    if environment == "production":
        has_key_env = bool(env.get("RINAVI_STORAGE_ENCRYPTION_KEY", "").strip())
        key_file_raw = env.get("RINAVI_STORAGE_ENCRYPTION_KEY_FILE", "").strip()
        if has_key_env and key_file_raw:
            return GateResult(
                gate="G5",
                description=desc,
                verdict="FAIL",
                evidence="both RINAVI_STORAGE_ENCRYPTION_KEY and RINAVI_STORAGE_ENCRYPTION_KEY_FILE are set",
            )
        if not has_key_env and not key_file_raw:
            return GateResult(
                gate="G5",
                description=desc,
                verdict="FAIL",
                evidence="production requires RINAVI_STORAGE_ENCRYPTION_KEY or RINAVI_STORAGE_ENCRYPTION_KEY_FILE",
            )
        if key_file_raw:
            key_file = Path(key_file_raw)
            if not key_file.is_file():
                return GateResult(
                    gate="G5",
                    description=desc,
                    verdict="FAIL",
                    evidence=f"RINAVI_STORAGE_ENCRYPTION_KEY_FILE does not exist: {key_file}",
                )

    worker_note = "workers=1" if workers == "1" else "workers=unset (default single-process)"
    return GateResult(
        gate="G5",
        description=desc,
        verdict="PASS",
        evidence=(
            f"env={environment}, storage_dir={storage_dir} (exists), "
            f"{worker_note}, rate_limit={rate_limit_uri}"
        ),
    )


def _check_dated_record(
    gate: str,
    desc: str,
    env: dict[str, str],
    env_var: str,
    label: str,
) -> GateResult:
    path_raw = env.get(env_var, "").strip()
    if not path_raw:
        return GateResult(
            gate=gate,
            description=desc,
            verdict="UNKNOWN",
            evidence=f"{env_var} is not set; no {label} record found",
        )

    path = Path(path_raw)
    if not path.is_file():
        return GateResult(
            gate=gate,
            description=desc,
            verdict="FAIL",
            evidence=f"{env_var} points to missing file: {path}",
        )

    try:
        text = path.read_text(encoding="utf-8", errors="replace")
    except OSError as exc:
        return GateResult(
            gate=gate,
            description=desc,
            verdict="FAIL",
            evidence=f"could not read {path}: {exc}",
        )

    dates = ISO_DATE_RE.findall(text)
    if not text.strip() or not dates:
        return GateResult(
            gate=gate,
            description=desc,
            verdict="UNKNOWN",
            evidence=f"{path} exists but contains no dated {label} entry (expected YYYY-MM-DD)",
        )

    return GateResult(
        gate=gate,
        description=desc,
        verdict="PASS",
        evidence=f"found {label} record in {path} (latest date {dates[-1]})",
    )


def check_g6_wipe_rehearsal(env: dict[str, str]) -> GateResult:
    """G6: Wipe rehearsed on the host with verification command logged."""
    return _check_dated_record(
        "G6",
        "Between-session wipe rehearsed and logged",
        env,
        "RINAVI_WIPE_RECORD_FILE",
        "wipe rehearsal",
    )


def check_g7_backup_drill(env: dict[str, str]) -> GateResult:
    """G7: Backup and restore drill done, including blob key."""
    return _check_dated_record(
        "G7",
        "Backup and restore drill done (incl. blob key)",
        env,
        "RINAVI_BACKUP_DRILL_FILE",
        "backup/restore drill",
    )


def check_g9_session_admin(env: dict[str, str]) -> GateResult:
    """G9: Consent forms, private folder, session log, recording decision."""
    desc = "Consent forms, folder, session log, recording"
    folder_raw = env.get("RINAVI_PILOT_FOLDER", "").strip()
    log_raw = env.get("RINAVI_SESSION_LOG", "").strip()
    recording = env.get("RINAVI_RECORDING_DECISION", "").strip()

    missing_vars: list[str] = []
    if not folder_raw:
        missing_vars.append("RINAVI_PILOT_FOLDER")
    if not log_raw:
        missing_vars.append("RINAVI_SESSION_LOG")
    if not recording:
        missing_vars.append("RINAVI_RECORDING_DECISION")

    if folder_raw:
        folder = Path(folder_raw)
        if not folder.exists() or not folder.is_dir():
            return GateResult(
                gate="G9",
                description=desc,
                verdict="FAIL",
                evidence=f"RINAVI_PILOT_FOLDER missing or not a directory: {folder}",
            )

    if log_raw:
        log_file = Path(log_raw)
        if not log_file.is_file():
            return GateResult(
                gate="G9",
                description=desc,
                verdict="FAIL",
                evidence=f"RINAVI_SESSION_LOG missing or not a file: {log_file}",
            )

    if missing_vars:
        return GateResult(
            gate="G9",
            description=desc,
            verdict="UNKNOWN",
            evidence=f"missing env input(s): {', '.join(missing_vars)}",
        )

    return GateResult(
        gate="G9",
        description=desc,
        verdict="PASS",
        evidence=(
            f"pilot_folder={folder_raw}, session_log={log_raw}, "
            f"recording_decision={recording!r}"
        ),
    )


def check_g10_blob_encryption(env: dict[str, str]) -> GateResult:
    """G10: Blob encryption at rest (item 101) — N/A while synthetic documents only."""
    desc = "Blob encryption at rest (item 101)"
    if _is_truthy(env.get("RINAVI_REAL_DOCUMENTS")):
        return GateResult(
            gate="G10",
            description=desc,
            verdict="FAIL",
            evidence="RINAVI_REAL_DOCUMENTS is true; real documents are blocked until item 83 + G5/G6/G7/G10 clear",
        )
    return GateResult(
        gate="G10",
        description=desc,
        verdict="N/A",
        evidence="not applicable — synthetic documents only (AES-GCM required before first real document)",
    )


def run_preflight(
    env: dict[str, str],
    *,
    interactive: bool,
    input_fn: Callable[[str], str] = input,
) -> list[GateResult]:
    """Evaluate all eleven runbook gates in order G1–G11."""
    return [
        _prompt_owner(
            "G1",
            "Item 82 discovery evidence exists",
            interactive=interactive,
            input_fn=input_fn,
        ),
        _prompt_owner(
            "G2",
            "Item 83 qualified legal review signed off",
            interactive=interactive,
            input_fn=input_fn,
        ),
        check_g3_health(env),
        check_g4_pilot_signin(env),
        check_g5_storage_and_env(env),
        check_g6_wipe_rehearsal(env),
        check_g7_backup_drill(env),
        _prompt_owner(
            "G8",
            "Support person, channel, and hours named",
            interactive=interactive,
            input_fn=input_fn,
        ),
        check_g9_session_admin(env),
        check_g10_blob_encryption(env),
        _prompt_owner(
            "G11",
            "Participants confirmed 18 or over",
            interactive=interactive,
            input_fn=input_fn,
        ),
    ]


def format_report(results: list[GateResult]) -> tuple[str, int]:
    """Format the gate table and return (rendered_text, exit_code)."""
    lines = [
        "RINAVI Pilot Preflight (runbook §3, gates G1–G11)",
        f"{'GATE':<4}  {'VERDICT':<7}  {'CHECKS':<48}  EVIDENCE",
        f"{'-' * 4}  {'-' * 7}  {'-' * 48}  {'-' * 40}",
    ]
    for r in results:
        lines.append(f"{r.gate:<4}  {r.verdict:<7}  {r.description:<48}  {r.evidence}")

    counts = {v: sum(1 for r in results if r.verdict == v) for v in ("PASS", "FAIL", "UNKNOWN", "N/A")}
    lines.append("")
    lines.append(
        f"Summary: {counts['PASS']} PASS, {counts['FAIL']} FAIL, "
        f"{counts['UNKNOWN']} UNKNOWN, {counts['N/A']} N/A — "
        f"{counts['UNKNOWN']} gate(s) UNKNOWN (owner decides whether a session runs)."
    )
    if counts["FAIL"] > 0:
        exit_code = 1
    elif counts["UNKNOWN"] > 0:
        exit_code = 2
    else:
        exit_code = 0
    lines.append(f"EXIT={exit_code}")
    return "\n".join(lines), exit_code


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Run RINAVI pilot preflight checks (read-only; inputs via env vars)."
    )
    parser.add_argument(
        "--no-prompt",
        action="store_true",
        help="Do not prompt interactively; mark owner-attestation gates as UNKNOWN.",
    )
    args = parser.parse_args(argv)

    interactive = sys.stdin.isatty() and not args.no_prompt
    results = run_preflight(dict(os.environ), interactive=interactive)
    report, exit_code = format_report(results)
    print(report)
    return exit_code


if __name__ == "__main__":
    raise SystemExit(main())
