#!/usr/bin/env python3
"""Pilot preflight check for RINAVI (runbook §3 gates G1–G11).

Standard library only. Reads configuration from environment variables (never
secrets in argv) and is strictly read-only: no writes, no deletes, no session
creation. Prompts the owner interactively for judgement-call gates (G1, G2, G8,
G9, G11) when attached to a TTY, or marks them UNKNOWN in non-interactive runs.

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
from datetime import date
from pathlib import Path
from typing import Callable

VALID_ENVIRONMENTS = frozenset({"development", "test", "production"})
TRUTHY_VALUES = frozenset({"1", "true", "yes", "on"})
ISO_DATE_RE = re.compile(r"\b\d{4}-\d{2}-\d{2}\b")
# The record's own date: a line that is labelled "Date" (the drill writes "- **Date:** ...").
_DATE_LINE_RE = re.compile(
    r"^[\s>*#|-]*date[\s*:|]+(?P<date>\d{4}-\d{2}-\d{2})\b", re.IGNORECASE | re.MULTILINE
)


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

    # The worker count is not visible from here: there is no settings field or
    # environment variable for it, and the container entrypoint pins
    # "uvicorn --workers 1" itself. A health response therefore cannot prove it,
    # so the evidence says where the single worker comes from instead of
    # implying that a variable was checked.
    return GateResult(
        gate="G3",
        description=desc,
        verdict="PASS",
        evidence=(
            f"GET {url} -> 200 {payload!r} over verified TLS; "
            "workers pinned by docker-entrypoint (--workers 1), not counted here"
        ),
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
            try:
                key_size = key_file.stat().st_size
            except OSError as exc:
                return GateResult(
                    gate="G5",
                    description=desc,
                    verdict="FAIL",
                    evidence=f"could not read {key_file}: {exc}",
                )
            if key_size == 0:
                return GateResult(
                    gate="G5",
                    description=desc,
                    verdict="FAIL",
                    evidence=(
                        f"RINAVI_STORAGE_ENCRYPTION_KEY_FILE is empty (0 bytes): {key_file}; "
                        "the app will refuse to start with it"
                    ),
                )
            try:
                key_file.resolve().relative_to(storage_dir.resolve())
            except ValueError:
                pass
            else:
                return GateResult(
                    gate="G5",
                    description=desc,
                    verdict="FAIL",
                    evidence=(
                        f"RINAVI_STORAGE_ENCRYPTION_KEY_FILE is inside RINAVI_STORAGE_DIR "
                        f"({key_file}); keep the key beside the vault and a copy outside it"
                    ),
                )

    return GateResult(
        gate="G5",
        description=desc,
        verdict="PASS",
        evidence=(
            f"env={environment}, storage_dir={storage_dir} (exists), "
            f"rate_limit={rate_limit_uri}; one worker is the deploy default "
            "(docker-entrypoint pins --workers 1), not counted here"
        ),
    )


# A record validator reads the whole record and returns None when satisfied, or
# (verdict, reason) when it is not.
RecordValidator = Callable[[str], "tuple[str, str] | None"]

# verify_wipe.py ends its output with one line: "verdict: clean" or
# "verdict: INCOMPLETE - surviving ...". Only a line that is that verdict, alone
# (optionally in a code fence or backticks), counts: a sentence that merely
# mentions "verdict: clean" is prose, not the verifier's read-back.
_VERDICT_LINE_RE = re.compile(r"^[\s`>*_-]*verdict:\s*(?P<verdict>.*?)[\s`*_]*$", re.IGNORECASE)
_SHA256_RE = re.compile(r"sha-?256", re.IGNORECASE)
_HEX64_RE = re.compile(r"\b[0-9a-f]{64}\b", re.IGNORECASE)
_SOURCE_WORDS = ("source", "original", "before backup", "pre-backup")
_RESTORED_WORDS = ("restored", "after restore", "post-restore")


def _wipe_verdict_validator(text: str) -> tuple[str, str] | None:
    """G6: the last read-back verdict in the record must be exactly 'clean'.

    The drill's own record pastes the verification from before the wipe (which
    must say INCOMPLETE) and then the one after it; the last one decides.
    """
    verdicts = [
        match.group("verdict").strip().lower()
        for line in text.splitlines()
        if (match := _VERDICT_LINE_RE.match(line))
    ]
    if not verdicts:
        return (
            "UNKNOWN",
            "has no verify_wipe read-back line ('verdict: clean' on a line of its own); "
            "paste the verifier's output into the record",
        )
    if verdicts[-1] != "clean":
        last = verdicts[-1]
        return "FAIL", f"the last verify_wipe verdict in the record is '{last}', not 'clean'"
    return None


# Lines about the database dump, the vault archive or the key file also carry a sha256, and a
# dump taken before and restored after will match even when the document did not come back.
_NOT_A_DOCUMENT_WORDS = ("dump", "database", "archive", "vault", "key file")


def _document_digests(text: str) -> tuple[set[str], set[str]]:
    """The sha256 values on source-document lines and on restored-document lines.

    Only a line that names a *document* counts, and a line that names both sides or
    something other than a document (a dump, an archive, the key) is not evidence.
    """
    source: set[str] = set()
    restored: set[str] = set()
    for line in text.splitlines():
        lowered = line.lower()
        if not _SHA256_RE.search(lowered) or "document" not in lowered:
            continue
        if any(word in lowered for word in _NOT_A_DOCUMENT_WORDS):
            continue
        digests = {d.lower() for d in _HEX64_RE.findall(line)}
        if not digests:
            continue
        is_restored = any(word in lowered for word in _RESTORED_WORDS)
        is_source = any(word in lowered for word in _SOURCE_WORDS)
        if is_restored and is_source:
            continue
        if is_restored:
            restored |= digests
        elif is_source:
            source |= digests
    return source, restored


def _matching_document_digest_validator(text: str) -> tuple[str, str] | None:
    """G7: exactly one source-document and one restored-document sha256, and they match."""
    source, restored = _document_digests(text)
    if len(source) > 1 or len(restored) > 1:
        return (
            "UNKNOWN",
            "lists more than one sha256 for the source or the restored document; "
            "the record must carry exactly one of each so the comparison is unambiguous",
        )
    if source and restored:
        if source == restored:
            return None
        return "FAIL", "the source and restored document sha256 values in the record differ"
    return (
        "UNKNOWN",
        "has no matching pair of sha256 lines for the source document and the restored "
        "document; the restore must read a document back and compare its bytes",
    )


def _record_date(text: str) -> tuple[date | None, str]:
    """The date of the record: its latest "Date:" line when it has one, else the latest real date.

    A record that has been appended to carries one dated line per drill, and the latest
    is the drill being certified. A string such as 2025-99-99 is not a date, and is not
    accepted as one. No age limit is applied here; how fresh a record must be is a rule
    for the owner to write down.
    """
    labelled: list[date] = []
    for match in _DATE_LINE_RE.finditer(text):
        raw = match.group("date")
        try:
            labelled.append(date.fromisoformat(raw))
        except ValueError:
            return None, f"the record's date '{raw}' is not a calendar date"
    if labelled:
        return max(labelled), ""
    valid: list[date] = []
    invalid: list[str] = []
    for raw in ISO_DATE_RE.findall(text):
        try:
            valid.append(date.fromisoformat(raw))
        except ValueError:
            invalid.append(raw)
    if valid:
        return max(valid), ""
    return None, f"the only date(s) in the record are not calendar dates: {', '.join(invalid)}"


def _check_dated_record(
    gate: str,
    desc: str,
    env: dict[str, str],
    env_var: str,
    label: str,
    *,
    required_any: tuple[str, ...] = (),
    required_all: tuple[str, ...] = (),
    validators: tuple[RecordValidator, ...] = (),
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

    found = ISO_DATE_RE.findall(text)
    if not text.strip() or not found:
        return GateResult(
            gate=gate,
            description=desc,
            verdict="UNKNOWN",
            evidence=f"{path} exists but contains no dated {label} entry (expected YYYY-MM-DD)",
        )
    record_date, date_problem = _record_date(text)
    if record_date is None:
        return GateResult(
            gate=gate,
            description=desc,
            verdict="FAIL",
            evidence=f"{path}: {date_problem}",
        )

    lowered = text.lower()
    missing = [term for term in required_all if term not in lowered]
    if required_any and not any(term in lowered for term in required_any):
        missing.append(" or ".join(required_any))
    if missing:
        # A dated file is not the gate: the runbook asks for the verification
        # command (G6) and the blob key in the restore (G7). The script cannot
        # read intent, so it refuses to PASS a record that does not even mention
        # the thing being checked.
        return GateResult(
            gate=gate,
            description=desc,
            verdict="UNKNOWN",
            evidence=(
                f"{path} has a dated entry but never mentions {'; '.join(missing)}; "
                "read the record and confirm it before the session"
            ),
        )

    for validate in validators:
        problem = validate(text)
        if problem is not None:
            verdict, reason = problem
            return GateResult(
                gate=gate,
                description=desc,
                verdict=verdict,
                evidence=f"{path} {reason}"
                if verdict == "UNKNOWN"
                else f"{path}: {reason}",
            )

    return GateResult(
        gate=gate,
        description=desc,
        verdict="PASS",
        evidence=f"found {label} record in {path} (record date {record_date.isoformat()})",
    )


def check_g6_wipe_rehearsal(env: dict[str, str]) -> GateResult:
    """G6: Wipe rehearsed on the host with verification command logged."""
    return _check_dated_record(
        "G6",
        "Between-session wipe rehearsed and logged",
        env,
        "RINAVI_WIPE_RECORD_FILE",
        "wipe rehearsal",
        required_any=("wipe", "verification", "verified"),
        # A failed verification still mentions "wipe" and "verification", and a
        # sentence can say "verdict: clean" without the verifier ever printing it.
        # The record only clears G6 if its last verify_wipe read-back line is clean.
        validators=(_wipe_verdict_validator,),
    )


def check_g7_backup_drill(env: dict[str, str]) -> GateResult:
    """G7: Backup and restore drill done, including blob key."""
    return _check_dated_record(
        "G7",
        "Backup and restore drill done (incl. blob key)",
        env,
        "RINAVI_BACKUP_DRILL_FILE",
        "backup/restore drill",
        # "key" alone is not evidence that the key was used in the restore, and a
        # lone sha256 is not evidence that a document came back. The record must
        # carry the same sha256 on a source-document line and a restored-document line.
        required_all=("backup", "restore", "key"),
        validators=(_matching_document_digest_validator,),
    )


def check_g9_session_admin(
    env: dict[str, str],
    *,
    interactive: bool,
    input_fn: Callable[[str], str] = input,
) -> GateResult:
    """G9: Consent forms, private folder, session log, recording decision.

    The folder and the log are checked; "printed twice" and "private folder" are
    things no environment variable can show, so they are asked, not inferred.
    """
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

    attestation = _prompt_owner(
        "G9",
        "Consent forms printed twice and the pilot folder kept private",
        interactive=interactive,
        input_fn=input_fn,
    )
    if attestation.verdict != "PASS":
        return GateResult(
            gate="G9",
            description=desc,
            verdict=attestation.verdict,
            evidence=attestation.evidence,
        )

    return GateResult(
        gate="G9",
        description=desc,
        verdict="PASS",
        evidence=(
            f"pilot_folder={folder_raw}, session_log={log_raw}, "
            f"recording_decision={recording!r}; {attestation.evidence}"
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
        check_g9_session_admin(env, interactive=interactive, input_fn=input_fn),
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
