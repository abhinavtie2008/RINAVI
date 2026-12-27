# G8 — Incident-response and support tabletop (sandbox, synthetic only)

**Run:** 2026-12-25 to 2026-12-27, against `main` @ `8f6c89f`, plus the regression tests in this PR.
**Environment:** a throwaway local stack in an Anthropic cloud sandbox: PostgreSQL 16, the
backend in pilot-invite mode, the production Next.js build, Chrome for Testing driven by
Playwright. Nothing was deployed, nothing was reachable from outside the sandbox, and no
participant, real citizen, government portal, Cloudflare Tunnel or support mailbox was involved.
All data is synthetic (`SPECIMEN`, `example.com`, the Aadhaar-shaped placeholder `0000 0000 0000`).

## 1. Status

| | |
|---|---|
| **G8** | **PENDING. Not complete, not claimed complete.** |
| Documented procedures | Exist: runbook §7 (support), §8 (incidents), §5 (wipe), `incident-drill.md`. Their wording has the contradictions listed in §7 below. |
| Technical behaviour behind the procedures | **Demonstrated in the sandbox**: refusal and withdrawal, document and account deletion, cross-account isolation, failed deletion with a real forced storage fault, failed invites, an API outage and recovery. |
| Operational readiness | **Not demonstrated.** No run on the operator's machine, no human facilitator/participant exchange, no real support mailbox, no independent reviewer, no timed human steps. The runbook's single-person model means the "tell the owner" and "independent review" steps cannot be exercised by anyone but the owner. |

This tabletop passing is not permission for any participant session, and it changes no consent,
retention, security or recording policy.

## 2. How each result was obtained (labels used below)

| Label | Meaning |
|---|---|
| **BROWSER-REAL** | Real Chrome, real backend, real PostgreSQL, real storage, real invites. Temporary spec, **not committed** (see §10). |
| **API-REAL** | HTTP against the same real stack, no browser. Driver script not committed. |
| **E2E-MOCKED** | Existing committed Playwright specs that mock or route-intercept failures (`offline-recovery`, etc.). Cited, not re-claimed as new evidence. |
| **TEST-ASGI** | Backend pytest through the ASGI app (SQLite default, PostgreSQL when `RINAVI_TEST_DATABASE_URL` is set). New ones are in this PR. |
| **DOC** | Read and cross-checked on paper only. |

## 3. Evidence matrix

Legend: **I** implemented, **T** tested (existing, committed), **N** new test or run in this PR,
**D** documented or simulated only, **U** unverified.

| Capability | I | T (existing) | N (this tabletop) | D | U |
|---|---|---|---|---|---|
| Consent gates documents, profile, drafts, cases | I | `test_consent*`, gating tests | BROWSER-REAL + API-REAL (A/B) | | |
| Erasure routes stay available after withdrawal | I | consent-gating tests | API-REAL all four purposes | | |
| Unsupported / unreadable file messages | I | `document-boundaries` e2e | BROWSER-REAL messages (A) | | |
| Document delete removes blob and extracted fields | I | vault tests | BROWSER-REAL blob count 3→2, API-REAL fields 0 | | |
| Profile values after their source document is deleted | I | partial | BROWSER-REAL (value kept as "Needs re-check", removable) | | |
| Account deletion removes **every** owned row and file via the route | I | only user/session/consent (`test_deletion.py`); blobs only (`test_deleting_account_purges_stored_files`) | **TEST-ASGI** `test_account_deletion_cascade.py` (closes `incident-drill.md` §4 gap 5) | | |
| Cross-account isolation, every id-bearing endpoint | I | per-module spot checks, `journey-resilience` e2e (one draft URL) | **TEST-ASGI** `test_cross_account_sweep.py`; API-REAL 24 calls; BROWSER-REAL 6 URLs plus 2 random-id controls | | |
| Audit trail holds no personal data | I | `test_audit_details.py` (static), runtime test | **TEST-ASGI** journey-level; API-REAL 252 rows scanned | | |
| Application logs hold no personal data | I | | API-REAL (717 lines), TEST-ASGI log capture | | |
| Failed storage purge keeps rows, no false success | I | G6 (PR #285, **not on `main`**) | BROWSER-REAL view of it; G6 not repeated | | |
| Second failure → stop pilot | | | | D (runbook §5/§8 only) | participant-facing text does not say it |
| Failed / expired / reused / revoked invite handling | I | `PilotInvite` unit tests (mocked UI) | API-REAL uniform 401, 429; BROWSER-REAL messages | | |
| Backend outage and recovery | I | `offline-recovery` (E2E-MOCKED) | BROWSER-REAL: real process killed, restarted, session survived | | |
| Health-check procedure | I | `test_pilot_closed_shape.py` | API-REAL: exit 2 when API down; flags `/docs` and `/openapi.json` in a non-production config | | on the operator's machine |
| Support boundaries (no documents, no OTP, no remote access) | | | | D (runbook §7, canned replies) | never exercised with a human |
| Privacy-preserving incident records | | | §6 scan of 4 synthetic records | D (no template in repo) | independent review |
| Local-only Phase A boundary in incident text | | | | D contradictions in §7 | |
| Keyboard and responsive behaviour | I | `keyboard*`, `accessibility`, mobile specs | existing desktop specs re-run; 390px overflow check on account page and outage page | | mobile projects not re-run |

## 4. Scenario results

### A. Wrong or unreadable document

- **Unsupported type** (`.docx`): BROWSER-REAL and API-REAL 415, "Supported types: PDF, PNG, JPEG, TXT." Clear.
- **Image** (PNG): accepted, shown as "Needs attention: Image text recognition is not configured… Upload a text-based PDF or TXT instead." Clear.
- **Malformed PDF**: "Needs attention: RINAVI could not read this file. Try a text-based PDF or TXT instead." Clear (the internal `PdfStreamError` code stays server-side).
- **Empty `.txt`**: answered with the same "Supported types…" message although `.txt` is supported. **Misleading (finding F1).**
- **Delete a document**: 204, blob removed, extracted fields 0, content 404. The vault page never mentions portals or official sites (BROWSER-REAL text scan).
- **Profile values promoted from the deleted document remain**, flagged "Needs re-check — the source document was deleted", each with Correct and Remove (BROWSER-REAL). The delete confirmation says only "Delete this document? This cannot be undone." and does not say these values stay (**F2**).
- **Wrong checklist group**: API-REAL 422 `document_not_suitable` / `unknown_group`. The web UI has no string for `document_not_suitable`; how it renders was not checked in the browser (**unverified**).

### B. Consent refused or withdrawn

- Refusal before upload: 403 `Active consent required for documents.processing`; no rows, no blob directory; the vault shows only the gate, no upload control (BROWSER-REAL).
- Withdrawal after data is stored: every gated route returns 403, every erasure route 204; sign-out and sign-in re-enable nothing; re-granting `documents.processing` adds a new row and leaves the other three purposes withdrawn (API-REAL).
- **Finding F3 (product/owner):** after withdrawing `documents.processing`, the Vault page lists no documents and offers no delete control (BROWSER-REAL: 0 rows, 0 delete controls), while its text says "you can delete anything at any time" and the Consent page says "delete documents and drafts yourself". The only erase-all path left is Delete my account (still offered). Whether withdrawal should leave documents listable for deletion is a consent-flow decision for the owner and legal review; **not changed here**.

### C. Suspected cross-account exposure

- **API-REAL:** 24 foreign-id calls (every id-bearing route and verb) by account B against A's real ids, compared with random-UUID controls: statuses identical (22×404, 2×204 idempotent deletes), bodies identical after masking the id, no A data in any B response; B linking or promoting A's document got the same answer as for a missing document; A's rows, digest and blobs unchanged.
- **BROWSER-REAL:** second browser context opened A's `/locker/<id>`, `/locker?case=<id>`, `/applications/<id>`, `/applications/<id>/packet`, `/vault`, `/profile`: no A string anywhere; the case and draft pages show the same "Could not load…" text as a random id.
- **TEST-ASGI (new, permanent):** `test_cross_account_sweep.py` repeats the sweep for every endpoint in the OpenAPI schema and fails when a new id-bearing endpoint is added without an entry. Responses and captured log lines hold none of A's strings.
- Logs: API log (717 lines) and audit rows (252) contained no email, filename, document text, reference number, purpose text, cookie name or token. One "Aadhaar-shaped" regex hit was a UUID segment.

### D. Failed deletion (G6 reused, not repeated)

- **BROWSER-REAL with a real fault** (`chattr +i` on a stored blob): two Delete my account attempts both showed "Account data could not be erased; try again" in an element with `role="alert"`, the signed-in user stayed shown, the page did not overflow at 390px. After the fault was removed, the third attempt succeeded, the storage directory was gone and the old cookie returned 401.
- Rows stay until the purge succeeds and no `account.deleted` event is written on failure (G6, PR #285; here only re-observed from the participant's side).
- **Finding F4:** the message is identical on the second failure and says "try again". The "second failure stops the pilot" rule exists only in runbook §5/§8, so a participant is invited to retry indefinitely unless the facilitator intervenes. Phase A has the facilitator present, so this is a wording and runbook-coupling question, not a data risk.
- Runbook §5 forbids deleting the storage directory by hand while rows remain. The "The key." paragraph ends "delete the directory anyway", which is about a leftover directory after a successful wipe but can be misread as allowing it (**F5**). The runbook does not say how to finish a stuck deletion once the cause is fixed; G6 showed re-running `wipe_session.py` works (idempotent).

### E. Unavailable application or blocked sign-in

- Invites: garbage, empty, reused, revoked, superseded by re-issue and expired all return the same 401 "Invite is invalid or has expired" (API-REAL); the page says "…Ask the facilitator for a new one." (BROWSER-REAL). Rate limit: 429 after 10/minute with "Too many sign-in attempts. Wait a minute, then try again." (seen in the browser by accident, then API-REAL).
- Incomplete link: "This invite link is incomplete. Ask the facilitator for a new link."
- Real outage (API process killed): the invite page says "Could not reach sign-in. Check the connection, then ask the facilitator to re-issue the invite." Upload during the outage says only "Upload failed." with no next step (**F6**). Neither page overflows at 390px.
- Recovery: API back in about 1 s; the same participant session still worked and an upload succeeded.
- Health check: `scripts/pilot_closed_shape.py` exits 2 with the API down. With it up in my non-production config it fails on open `/docs` and `/openapi.json`, which is the correct reading for that config; on the operator's machine it was not run.
- Runbook §2 still says "Before exposing the tunnel", which is the superseded remote-host wording.

### F. Support escalation (DOC only)

Runbook §7 is consistent with every requirement in the task: no in-session support, a document offered to support is refused in one sentence and logged as an incident, never a password or OTP, nothing submitted for anyone, no remote access, an Assist-only third canned reply, no mailbox address in the repo (privacy notice and terms use `[contact email]` placeholders). A search of the repository's Markdown found no private email address. Gaps: **F7** the participant briefing does not tell participants not to send documents, ID numbers, passwords or OTPs to support (only the first canned reply does, after the fact); no email was sent and no participant was contacted.

## 5. Browser coverage, honestly

Real browser, new: A, B, C, D, E as above (one temporary spec, 5 tests, 5 passed, desktop project only).
Existing specs re-run against the same stack (desktop project): `document-boundaries`, `citizen-flow`, `offline-recovery`, `journey-resilience`, `keyboard`, `keyboard-journey`, `accessibility`: 18 passed, 1 failed. The failure is `citizen-flow` "rate-limited account export", which failed only because I had loosened the export rate limit for that run; **I did not re-run it with default limits**, so I make no claim for it. Mobile projects, `packet-print-spacing` and `low-bandwidth` were not re-run. Mocked-failure behaviour (`offline-recovery`) is not new evidence.

## 6. Privacy-preserving incident records

The repository has **no incident-log template** and the log lives outside it. As a proposal only, four synthetic records (S1, S1, S2, S3) were written with these fields: id, severity, opened/closed times with time zone, session label (not a name), incident class, action taken, data held by RINAVI after the action, audit actions to correlate with, closer. A regex scan for email, 12-digit (grouped or not), 10-digit, 32+ character secrets, cookie names, UUIDs, `SPECIMEN` / document text and `#token=` found **0 hits** in all categories. Each record can be correlated with audit-event actions and times without reproducing anything the participant typed. What this does not show: that a human will write records this way, or any independent review (see §7 item 5). A record field list is not part of any compliance document here; adopting one is an owner decision.

## 7. Operational consistency audit (nothing resolved; owner and legal questions left open)

1. **Where incidents are recorded.** Runbook and G9 say a private log outside the repo. `recording-consent.md` line 111 says "the incident in `docs/evaluation/` without personal data"; the facilitator script's stop-conditions table says similar.
2. **Briefing and script describe a recording and a six-box form that no longer exist.** The briefing says "six tick-boxes" (lines 35, 57) and "delete the notes and recording within 7 days" (38); the script says "Six boxes" (25), "Stop recording immediately" (113), "Announce when recording starts and stops" (124). `recording-consent.md` now has three boxes and decision G9 is no recording at all.
3. **Remote sessions.** The script's "Remote sessions" section (line 117, video calls, "wait two minutes, then email") contradicts Phase A local-only. The runbook §2 "Before exposing the tunnel" (line 154) is the same carry-over.
4. **S3 time limit.** `incident-drill.md` says to stop troubleshooting after 5 minutes; runbook §8 has no time limit.
5. **Single person.** Facilitator, support and compliance owner are the same person (§1), so "tell the owner the same day" is circular and no independent review of an incident record exists.
6. **Missing classes.** §8 has no class for cross-account exposure or processing after consent was withdrawn. Whether a document offered through the support mailbox is S1 is ambiguous (§7 says "incident", §8 S1 says "real data entered").
7. **§8 S1 does not point to §5 steps 2–6** (`incident-drill.md` gap 1).
8. **Participant-facing text vs runbook:** F4 (retry vs stop) and F6 (outage upload has no next step).

## 8. Findings and disposition

| # | Finding | Severity | Disposition |
|---|---|---|---|
| F1 | Empty `.txt` upload gets the "Supported types" message | low (wording) | reported, not changed |
| F2 | Delete-document confirmation does not say promoted profile values remain | low (wording) | reported, not changed |
| F3 | After withdrawing document processing, no way to list or delete documents except deleting the account | medium (consent-flow design) | **owner/legal decision**, not changed |
| F4 | Second deletion failure shows the same "try again" text; the stop rule is runbook-only | low | owner decision on wording/runbook |
| F5 | "delete the directory anyway" can be misread; no "finish a stuck deletion" step | low (docs) | owner; compliance docs not edited here |
| F6 | Upload during outage says only "Upload failed." | low (wording) | reported, not changed |
| F7 | Briefing omits "do not send documents/IDs/passwords/OTPs to support" | low (docs) | owner; reviewer materials not edited |
| F8 | `incident-drill.md` §4 gap 5 (no route-level cascade test) | test gap | **closed by this PR** |

No defect in the isolation, deletion or consent enforcement itself was found. The new tests are coverage for gaps, not fixes: the application code is unchanged.

## 9. Tests added (this PR)

- `backend/tests/journeys.py`: seeds one synthetic citizen across every owned table.
- `backend/tests/integration/test_account_deletion_cascade.py` (2 tests): `DELETE /auth/account` over a full journey leaves every table at exactly the bystander's counts, removes the blob directory and keeps the bystander's two blobs; a guard fails if a table is added that the journey does not populate; the audit trail survives with no actor and no personal data.
- `backend/tests/integration/test_cross_account_sweep.py` (7 tests): the sweep, a guard that every id-bearing OpenAPI route has an entry, document linking and promotion from a foreign document, and list and export views.
- **Red then green:** with `purge_user` made a no-op, with the `ProfileValue` cascade removed, and with audit redaction disabled the cascade tests fail; with the document and case ownership filters removed the sweep fails; with one route removed from the table the guard fails. All restored and green.
- Results: the two new files plus `test_deletion.py` and `test_wipe.py` 23 passed on PostgreSQL 16; full backend suite 756 passed on SQLite; `ruff check` and `pyright` clean on the new files.

## 10. Not run, not committed

- Not run: anything on the operator's Windows machine; real support mailbox; human facilitator or participant; timed human steps; mobile Playwright projects; the rate-limited export spec under default limits; container/Docker verification (Docker Hub unreachable); `pilot_preflight.py`.
- Not committed: the temporary browser spec, the HTTP driver script and the incident-record scan, because they depend on a sandbox-only stack (a forced `chattr +i` fault, a killed process). The committed tests cover the same isolation and deletion guarantees without that scaffolding.

## 11. Outstanding owner and legal decisions

1. F3: should withdrawing document processing keep documents listable and deletable?
2. Where incident records live (item 1) and whether a field list like §6 is adopted.
3. Whether the briefing and facilitator script are reconciled with no-recording, three boxes and local-only (items 2 and 3).
4. Whether an incident class for cross-account exposure or withdrawn-consent processing is added to §8, and the S3 time limit (items 4 and 6).
5. Whether any independent review of incident records is required given the single-person model.
6. Participant-facing wording: F1, F2, F4, F6, F7.
7. Wording of the "delete the directory anyway" paragraph and a "finish a stuck deletion" step (F5).
8. Whether image uploads should be refused up front (earlier owner decision WP8 row 8 says PDF/TXT only; the app accepts PNG/JPEG and then cannot read them).
9. The legal review's own sign-off; nothing here substitutes for it.

## 12. Proposed (not made) index updates

If the owner agrees after the legal review: G8 row = PENDING with this report as evidence of sandbox technical rehearsal; the G6 report (PR #285) and G7 report (PR #286) are referenced by PR number because they are not on `main`.
