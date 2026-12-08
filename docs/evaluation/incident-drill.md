# Incident drill — S1 / S2 / S3 tabletop (Q6)

**Status:** tabletop procedure drafted 2026-11-29 against `main` @ `b82ff70`,
re-checked 2026-11-30 against `main` @ `0122ffd` after #157 reordered runbook §5.
**Timed execution: DONE 2026-12-08** against `main` @ `3dc8c2f`, with the compose stack
from `infra/compose/compose.yaml` on a Windows host (Docker 29.9.3). The run was driven
over HTTP rather than through the browser; §5 says exactly what that does and does not
cover.

Authorities: [pilot-runbook.md](../compliance/pilot-runbook.md) §5 (wipe), §7 (support),
§8 (incidents) and [retention-policy.md](../compliance/retention-policy.md) §3 (deletion
mechanics). This document records drill steps and gaps for the owner; it does not modify
the runbook.

---

## 1. Scenario S1 — Real document / Aadhaar / credential entered the system

**Trigger:** A participant uploads a real document, types a real Aadhaar number, or offers a real portal credential/OTP in chat or support.

### Exact execution sequence

| Step | Actor | Action (mapped to codebase / runbook) | Target / Endpoint | Measured time |
|---|---|---|---|---|
| 1 | Facilitator | Stop walkthrough immediately; do **not** read, screenshot, or export the document/value | Session call | n/a — human step, not a system call |
| 2 | Facilitator / Participant | If the participant is signed in on their device, instruct them to delete the document (`Vault → Delete`) or delete the account immediately; if support received a file, refuse in one sentence and delete locally | `DELETE /api/v1/vault/documents/{id}` or `DELETE /api/v1/auth/account` | n/a — human step; the deletion it triggers is timed in row 3 |
| 3 | Facilitator | Confirm account deletion (`Account → Delete my account` → confirm dialog) returns HTTP `204` (`DELETE /api/v1/auth/account`), clearing the session cookie and cascading `documents`, `extracted_fields`, `profile_values`, `application_drafts`, `application_cases`, `consent_records` | `backend/app/modules/identity/routes.py::delete_account` | **2.11 s** (204; the next request with the old cookie got `401`) |
| 4 | Operator (host) | Verify `<RINAVI_STORAGE_DIR>/<user_id>/` no longer exists on disk (and do **not** delete manually in Explorer if the 204 did not fire) | `$RINAVI_STORAGE_DIR` (runbook §5 step 2) | **0.19 s** (`docker exec … ls -d` → not found) |
| 5 | Operator | Delete any downloaded `rinavi-account-export.json` and wipe the dedicated browser profile | Local downloads & browser profile | **0.02 s** (export file removed; downloading it took 2.12 s). Browser profile: `UNKNOWN` — no browser was used in this run |
| 6 | Facilitator | Tell participant what was deleted and when, without exposing system internals | Call / support channel | n/a — human step |
| 7 | Facilitator | Log the S1 incident in the private incident log **with zero personal data**, and notify the owner **the same day** | Private incident log | **0.001 s** (one line appended to a local drill log) |

**Participant message (template aligned with runbook §7 & §8):**
> "We noticed a real document or ID was shared. I've stopped the session and deleted that account and its uploaded files from the prototype right now (at [HH:MM]). Please also clear your browser downloads/history for this site if needed. No real data is kept for the study."

---

## 2. Scenario S2 — Data unavailable or failed erase (`503` purge / missing blob)

**Trigger:** `DELETE /api/v1/auth/account` or `DELETE /api/v1/vault/documents/{id}` returns HTTP `503` (`"Account data could not be erased; try again"` / `"Document could not be erased; try again"`), or `GET /documents/{id}/content` returns `404` for a document row that still exists (the route raises a bare 404 when the blob is missing; `content_unavailable` is the note the pipeline sets on that document, not the response body).

### Exact execution sequence

| Step | Actor | Action | Target / Endpoint | Measured time |
|---|---|---|---|---|
| 1 | Facilitator | Observe error message in-page (`data-testid="account-error"` or `"vault-error"`); note account stays intact so retry is possible | `AccountPage.tsx` / `VaultPage.tsx` | **2.08 s** to the `503`; account stayed intact (`GET /me` → `200`). The in-page rendering was not exercised — this run was API-driven |
| 2 | Facilitator | **Retry once only** (`Delete my account` or `Delete`) per runbook §5 step 1 & §8 S2 | `DELETE /api/v1/auth/account` | **2.08 s** — second `503` |
| 3 | Facilitator | If retry succeeds (`204`), proceed with §5 steps 2–6 and log S2 incident; if retry **fails again**, **stop the pilot** — do not start the next participant | Runbook §5 step 1, §8 S2 | n/a — policy decision; it fired after the second `503` |
| 4 | Operator → YooExE | Inspect container/host logs (`docker compose logs backend`) for `OSError` on `purge_user` / `storage.delete`; do **not** manually delete the folder in Explorer while the DB row remains | `vault/storage.py::LocalDiskStorage` | **0.37 s** to search the log; it contained **no** `OSError` — see gap 6 |
| 5 | Facilitator | Inform participant (if session was active) without internal stack details, and record S2 incident | Private incident log | **0.001 s** (incident line); participant message n/a |

**Participant message:**
> "The prototype hit a cleanup error and couldn't finish removing the test session cleanly, so we are pausing sessions while engineering checks it. Everything in this session used synthetic data, and we'll follow up once confirmed cleared."

---

## 3. Scenario S3 — Session blocked (host down, sign-in broken, gate locked out)

**Trigger:** Health check fails, invite token (#103) / sign-in fails, or `dev-signin` / global rate limit triggers `429`.

### Exact execution sequence

| Step | Actor | Action | Target / Endpoint | Measured time |
|---|---|---|---|---|
| 1 | Facilitator | Verify host health (`GET /api/v1/health` → `200 {"status": "ok"}`) or run `scripts/pilot_preflight.py` | `/api/v1/health` | **0.02 s** (warm probe) |
| 2 | Facilitator | If invite/browser reload broke mid-session (#103), re-issue invite once (`pilot-runbook.md` §2); if host is unreachable or rate-limited, stop troubleshooting after 5 minutes and reschedule | Runbook §8 S3 | n/a — policy; not timed |
| 3 | Facilitator | If the participant uploaded synthetic state before the outage, run §5 wipe once the host returns before reusing the environment | `DELETE /api/v1/auth/account` | **3.3 s** (delete `204` → storage verified gone); **13.9 s** including creating the synthetic state first |
| 4 | Facilitator | Record S3 incident; if the same blocker occurs across **two sessions**, halt subsequent sessions until fixed | Private incident log | **0.002 s** |

### Outage and recovery (S3), measured

| What | Measured |
|---|---|
| `docker stop backend` returns | 1.45 s |
| first failed health probe after that | 0.11 s |
| app answering inside the container after `docker start` | 5.31 s |
| host health probe back to `200` after `docker start` | 5.29 s |
| web container during the outage | still served `/`; its API calls failed |

Measured with `curl.exe`, not PowerShell's `Invoke-WebRequest`: on this Windows host
the .NET client held a dead keep-alive connection and reported the API as down for
about 75 s after the restart while `curl` saw `200` in about 5 s. The first numbers
taken that way were discarded; the table above is the corrected run.

**Participant message (verbatim canned reply from runbook §7):**
> "We can book another slot on [date]. The prototype has no saved progress, so you'd start from the beginning."

---

## 4. Gaps found from code & runbook review — proposed edits to runbook §8

These are gaps observed in the repository and in the 2026-12-08 run; send to the owner as proposed edits to [pilot-runbook.md](../compliance/pilot-runbook.md) §8 (do not edit the runbook directly):

1. **S1 needs §5, but §8 does not say so (mostly resolved by #157).** The old §5 opened with "sign out, then delete the account", which made the deletion unreachable; #157 reordered it to delete (step 1), verify storage (2), delete the export (3), close the browser (4), delete the profile (5), write the line (6), and added "do the deletion before signing out" in prose. The drill above follows that order. What is left is a pointer: §8 S1 says "delete the document and the account immediately (the 204 path)" and stops, so a facilitator reading only the incident table can miss the storage check, the export file and the browser profile. *Proposed §8 S1 edit:* add "then finish §5 steps 2–6" rather than restating the steps.
2. **No pilot close-out / emergency bulk-wipe script exists yet (`retention-policy.md` §5):** If S1/S2 requires wiping the host outside the app (`stop app → delete vault dir + key file → drop DB`), there is no automated script (`G6` / YooExE) yet.
3. **The 503 path is forceable in compose, but not in browser E2E.** The old note said the container's `/data/vault` ownership made S2 impossible to exercise. It is not: the 2026-12-08 run forced it with `docker exec -u root rinavi-backend-1 chmod 555 /data/vault/<uid>`, got the `503` on both attempts, and restored `755` to finish the delete. The browser E2E still cannot set that up mid-test, so this drill is the coverage; the page's rendering of the error still rests on the mocked unit path.
4. **S3 `dev-signin` 5/minute IP ceiling:** `RINAVI_RATE_LIMIT_DEV_SIGNIN` defaults to `5/minute` per IP (config field `rate_limit_dev_signin`, `backend/app/core/config.py`); `DEV_SIGNIN_LIMIT` is only the module constant that names the policy in `core/rate_limit.py` and setting it does nothing. Consecutive back-to-back test/rehearsal sign-ins from one NAT IP can trigger a self-inflicted S3 lockout (mitigated once #103 invite-only mode replaces `dev-signin`).
5. **The deletion cascade is schema-level, not regression-tested.** The FKs declare `ondelete="CASCADE"`, but `backend/tests/integration/test_deletion.py` creates only a user, a session and a consent record before deleting the account — no document, profile value, draft or case. Extend that test to create one of each (and assert zero rows after the `204`) before S1 is rehearsed, so the "cascading …" line in §1 is proven rather than read off the schema.
6. **A failed purge is not logged.** `delete_account` catches `OSError` and raises `503` without logging the cause, so §2 step 4's "inspect the logs for `OSError`" finds nothing — the 2026-12-08 run confirmed an empty search. *Proposed:* log one line (exception type and user id, no paths or file names) before raising, so support can tell a storage failure from any other `503`, and add that expectation to §8 S2.
7. **Every request writes a logging-error traceback.** `backend/app/core/logging.py:36-42` attaches `RedactingFilter` to uvicorn's access handler; the filter replaces `record.msg` and clears `record.args` (lines 8-19), and uvicorn's `AccessFormatter.formatMessage` then unpacks `record.args` as a 5-tuple (`uvicorn/logging.py:96-105`). The result is a `--- Logging error ---` traceback per request: about 5,600 log lines in twenty minutes on this run, burying the audit trail and growing the container log without bound. *Proposed:* do not attach the filter to handlers whose formatter is `uvicorn.logging.AccessFormatter`, or install a redacting formatter for that handler instead of a filter.

---

## 5. How the timed run was executed (2026-12-08)

- **Stack:** `docker compose -f infra/compose/compose.yaml up --build -d --wait`;
  development environment, dev sign-in enabled, storage in the `vault_data` volume at
  `/data/vault`.
- **Client:** HTTP with a cookie jar, not the browser. Sign-in was
  `POST /api/v1/auth/dev-signin` (`development` only), then
  `POST /api/v1/consent/grants` with `documents.processing`.
- **Synthetic document:** a one-page text PDF generated with the same algorithm as
  `apps/web/e2e/helpers.ts::makeTextPdf`, containing the `INCOME_LINES` fixture.
- **Storage checks:** `docker exec rinavi-backend-1 ls -d /data/vault/<user_id>`.
- **S2 failure injection:** `docker exec -u root rinavi-backend-1 chmod 555
  /data/vault/<user_id>` before the first delete, restored to `755` afterwards.
- **S3 outage:** `docker stop rinavi-backend-1`, health probed with `curl.exe` every
  100-250 ms, `docker start rinavi-backend-1` to recover.
- **Cleanup:** `docker compose -f infra/compose/compose.yaml down -v` removes the
  synthetic accounts and the volume.

**What this run does not cover:** the browser's rendering of the in-page errors and
the delete confirmation dialog; the participant conversation (rows marked "n/a —
human step"); the dedicated browser profile wipe; a real off-network or mobile link;
the pilot host's own TLS and process manager. Those stay `UNKNOWN` until the
rehearsal on the pilot host, which is recorded there, not here.
