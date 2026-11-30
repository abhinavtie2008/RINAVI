# Incident drill — S1 / S2 / S3 tabletop (Q6)

**Status:** tabletop procedure drafted 2026-11-29 against `main` @ `b82ff70`, re-checked 2026-11-30 against `main` @ `0122ffd` after #157 reordered runbook §5. **Timed execution: PENDING** — Docker is not installed in this environment, so live compose-stack stopwatch timings are marked `UNKNOWN` until run against `infra/compose/compose.yaml`.

Authorities: [pilot-runbook.md](../compliance/pilot-runbook.md) §5 (wipe), §7 (support), §8 (incidents) and [retention-policy.md](../compliance/retention-policy.md) §3 (deletion mechanics). This document records drill steps and gaps for the owner; it does not modify the runbook.

---

## 1. Scenario S1 — Real document / Aadhaar / credential entered the system

**Trigger:** A participant uploads a real document, types a real Aadhaar number, or offers a real portal credential/OTP in chat or support.

### Exact execution sequence

| Step | Actor | Action (mapped to codebase / runbook) | Target / Endpoint | Measured time |
|---|---|---|---|---|
| 1 | Facilitator | Stop walkthrough immediately; do **not** read, screenshot, or export the document/value | Session call | `UNKNOWN` |
| 2 | Facilitator / Participant | If the participant is signed in on their device, instruct them to delete the document (`Vault → Delete`) or delete the account immediately; if support received a file, refuse in one sentence and delete locally | `DELETE /api/v1/vault/documents/{id}` or `DELETE /api/v1/auth/account` | `UNKNOWN` |
| 3 | Facilitator | Confirm account deletion (`Account → Delete my account` → confirm dialog) returns HTTP `204` (`DELETE /api/v1/auth/account`), clearing the session cookie and cascading `documents`, `extracted_fields`, `profile_values`, `application_drafts`, `application_cases`, `consent_records` | `backend/app/modules/identity/routes.py::delete_account` | `UNKNOWN` |
| 4 | Operator (host) | Verify `<RINAVI_STORAGE_DIR>/<user_id>/` no longer exists on disk (and do **not** delete manually in Explorer if the 204 did not fire) | `$RINAVI_STORAGE_DIR` (runbook §5 step 2) | `UNKNOWN` |
| 5 | Operator | Delete any downloaded `rinavi-account-export.json` and wipe the dedicated browser profile | Local downloads & browser profile | `UNKNOWN` |
| 6 | Facilitator | Tell participant what was deleted and when, without exposing system internals | Call / support channel | `UNKNOWN` |
| 7 | Facilitator | Log the S1 incident in the private incident log **with zero personal data**, and notify the owner **the same day** | Private incident log | `UNKNOWN` |

**Participant message (template aligned with runbook §7 & §8):**
> "We noticed a real document or ID was shared. I've stopped the session and deleted that account and its uploaded files from the prototype right now (at [HH:MM]). Please also clear your browser downloads/history for this site if needed. No real data is kept for the study."

---

## 2. Scenario S2 — Data unavailable or failed erase (`503` purge / missing blob)

**Trigger:** `DELETE /api/v1/auth/account` or `DELETE /api/v1/vault/documents/{id}` returns HTTP `503` (`"Account data could not be erased; try again"` / `"Document could not be erased; try again"`), or `GET /documents/{id}/content` returns `404` for a document row that still exists (the route raises a bare 404 when the blob is missing; `content_unavailable` is the note the pipeline sets on that document, not the response body).

### Exact execution sequence

| Step | Actor | Action | Target / Endpoint | Measured time |
|---|---|---|---|---|
| 1 | Facilitator | Observe error message in-page (`data-testid="account-error"` or `"vault-error"`); note account stays intact so retry is possible | `AccountPage.tsx` / `VaultPage.tsx` | `UNKNOWN` |
| 2 | Facilitator | **Retry once only** (`Delete my account` or `Delete`) per runbook §5 step 1 & §8 S2 | `DELETE /api/v1/auth/account` | `UNKNOWN` |
| 3 | Facilitator | If retry succeeds (`204`), proceed with §5 steps 2–6 and log S2 incident; if retry **fails again**, **stop the pilot** — do not start the next participant | Runbook §5 step 1, §8 S2 | `UNKNOWN` |
| 4 | Operator → YooExE | Inspect container/host logs (`docker compose logs backend`) for `OSError` on `purge_user` / `storage.delete`; do **not** manually delete the folder in Explorer while the DB row remains | `vault/storage.py::LocalDiskStorage` | `UNKNOWN` |
| 5 | Facilitator | Inform participant (if session was active) without internal stack details, and record S2 incident | Private incident log | `UNKNOWN` |

**Participant message:**
> "The prototype hit a cleanup error and couldn't finish removing the test session cleanly, so we are pausing sessions while engineering checks it. Everything in this session used synthetic data, and we'll follow up once confirmed cleared."

---

## 3. Scenario S3 — Session blocked (host down, sign-in broken, gate locked out)

**Trigger:** Health check fails, invite token (#103) / sign-in fails, or `dev-signin` / global rate limit triggers `429`.

### Exact execution sequence

| Step | Actor | Action | Target / Endpoint | Measured time |
|---|---|---|---|---|
| 1 | Facilitator | Verify host health (`GET /api/v1/health` → `200 {"status": "ok"}`) or run `scripts/pilot_preflight.py` | `/api/v1/health` | `UNKNOWN` |
| 2 | Facilitator | If invite/browser reload broke mid-session (#103), re-issue invite once (`pilot-runbook.md` §2); if host is unreachable or rate-limited, stop troubleshooting after 5 minutes and reschedule | Runbook §8 S3 | `UNKNOWN` |
| 3 | Facilitator | If the participant uploaded synthetic state before the outage, run §5 wipe once the host returns before reusing the environment | `DELETE /api/v1/auth/account` | `UNKNOWN` |
| 4 | Facilitator | Record S3 incident; if the same blocker occurs across **two sessions**, halt subsequent sessions until fixed | Runbook §8 S3 | `UNKNOWN` |

**Participant message (verbatim canned reply from runbook §7):**
> "We can book another slot on [date]. The prototype has no saved progress, so you'd start from the beginning."

---

## 4. Gaps found from code & runbook review — proposed edits to runbook §8

These are gaps observed directly in the repository; send to the owner as proposed edits to [pilot-runbook.md](../compliance/pilot-runbook.md) §8 (do not edit the runbook directly):

1. **S1 needs §5, but §8 does not say so (mostly resolved by #157).** The old §5 opened with "sign out, then delete the account", which made the deletion unreachable; #157 reordered it to delete (step 1), verify storage (2), delete the export (3), close the browser (4), delete the profile (5), write the line (6), and added "do the deletion before signing out" in prose. The drill above follows that order. What is left is a pointer: §8 S1 says "delete the document and the account immediately (the 204 path)" and stops, so a facilitator reading only the incident table can miss the storage check, the export file and the browser profile. *Proposed §8 S1 edit:* add "then finish §5 steps 2–6" rather than restating the steps.
2. **No pilot close-out / emergency bulk-wipe script exists yet (`retention-policy.md` §5):** If S1/S2 requires wiping the host outside the app (`stop app → delete vault dir + key file → drop DB`), there is no automated script (`G6` / YooExE) yet.
3. **503 path cannot be exercised in browser E2E against compose:** `AccountPage.tsx` and `VaultPage.tsx` handle 503 cleanly in unit logic, but the compose container owns `/data/vault` as UID `10001`, so S2 (`503`) lacks an automated compose-level E2E test and relies on backend unit/integration coverage + tabletop execution.
4. **S3 `dev-signin` 5/minute IP ceiling:** `RINAVI_RATE_LIMIT_DEV_SIGNIN` defaults to `5/minute` per IP (config field `rate_limit_dev_signin`, `backend/app/core/config.py`); `DEV_SIGNIN_LIMIT` is only the module constant that names the policy in `core/rate_limit.py` and setting it does nothing. Consecutive back-to-back test/rehearsal sign-ins from one NAT IP can trigger a self-inflicted S3 lockout (mitigated once #103 invite-only mode replaces `dev-signin`).
5. **The deletion cascade is schema-level, not regression-tested.** The FKs declare `ondelete="CASCADE"`, but `backend/tests/integration/test_deletion.py` creates only a user, a session and a consent record before deleting the account — no document, profile value, draft or case. Extend that test to create one of each (and assert zero rows after the `204`) before S1 is rehearsed, so the "cascading …" line in §1 is proven rather than read off the schema.

---

## 5. How to complete the timed run

Once Docker is installed:
1. Run `docker compose -f infra/compose/compose.yaml up --build -d --wait`.
2. Walk S1 (upload synthetic PDF, trigger account delete `204`, inspect `vault_data` volume) with a stopwatch and replace `UNKNOWN` cells in §1.
3. Walk S2 (simulate storage failure or verify `404` missing blob recovery) and S3 (stop backend container, observe health check + recovery time) and record actual durations and date.
