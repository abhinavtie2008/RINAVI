# RINAVI V1 execution plan — engineering and operations

**Status:** proposed execution plan, reconciled 2026-12-14. **Baseline
checked:** 2026-12-14, `origin/main` at `8f6c89f` (#267). On that commit the CI
jobs (backend, backend-postgres, offline-install, web, docker, changes) and the
CodeQL analyses succeeded, and `e2e` was skipped on the push event; that skip is
not an E2E pass. The only open PR was #241 (discovery findings, not part of this plan) and
there were no open issues.

**Scope:** finish the engineering, security, product-quality and operational
work identified for RINAVI V1, maintaining the Assist-only, synthetic-data
boundary. **G1 (discovery evidence) and G2 (qualified legal/privacy review) are
intentionally excluded from this plan.** Their exclusion does not mark them
complete, waive them, or authorize sessions. This plan is not a launch approval.

**Authority:** `docs/compliance/wp8-pilot-readiness.md` remains authoritative for
compliance decisions; the applicable runbook remains authoritative for pilot
operations. This plan provides execution order, technical acceptance criteria,
and evidence expectations. Historical V1 checklist entries must be verified
before reuse.

## V1 definition and constraints

For this plan, “V1” means a reliable, accessible, tested **Assist-only** product
for one Delhi income-certificate workflow, plus the technical and operational
preparation for a controlled synthetic pilot. The citizen reviews and submits
through official channels. The plan does not add a second service or change the
portal-access level.

Always keep these constraints:

- Synthetic fixtures and SPECIMEN documents only. No real personal documents,
  Aadhaar data, portal credentials, OTPs, CAPTCHA solutions, or participant
  records in development, tests, the public repository, or third-party AI tools.
- No runtime LLM for extraction, validation, consent, eligibility, or
  submission.
- No portal scraping, session access, browser extension, automated fill, or
  submission by RINAVI.
- No minors in the planned pilot; preserve the existing adults-only screen.
- A feature or green CI run does not clear a human-owned gate.

## Current starting point

The main branch already has the core modules, one service pack, deterministic
PDF/TXT extraction, consent, vault, profile, drafts, case tracking, a local
Compose demo, and backend/PostgreSQL/web/Docker CI. Important remaining facts:

- Pilot invite-only sign-in (checklist item 103) is built; the local
  production-config smoke passed, while manual non-facilitator/off-network
  verification and the host smoke are still outstanding.
- **Phase A scope is local-only:** one operator-controlled machine, no
  internet-facing deployment, adult supervised volunteers one at a time,
  synthetic `SPECIMEN` documents, assist-only, notes only (no recording),
  English (`docs/compliance/reviewer-brief.md`). The Cloudflare Tunnel at
  ADR-0004 rung 2 is a recorded founder decision for a later hosting step, not
  something built or tested; host-specific storage/key configuration and
  provisioning are not in place, and anything internet-reachable stays gated by
  item 83 and G4. ADR-0004, `pilot-runbook.md` (G3) and `data-map.md` still
  call rung 2 the decided host and are not changed here; whether the runbook's
  host gates apply unchanged to a local-only Phase A is for the owner and the
  qualified reviewer to settle.
- The session-wipe script and its independent verifier exist in current `main`.
  A local rung-1 rehearsal passed on 2026-12-06 (script + verifier, blobs, both
  invite states, audit severing; `docs/evaluation/session-wipe-drill.md`). The
  **host rehearsal and the manual browser/export/folder checks** are outstanding.
- G7's technical half is now proven: a 2026-12-06 local rung-1 drill restored
  the database, vault archive and key and matched document bytes. The gate
  remains pending for the host repeat with the approved encrypted drive and
  production config.
- The reviewer pack carries its own assessed-baseline stamp, which this plan
  does not restate or alter. Other planning and review documents may carry older
  commit references and statuses and need verification before reuse.
  `v1-checklist.md` is a historical snapshot and is not updated here.
- Product quality: browser-journey coverage is **DONE** (1A). Accessibility,
  responsive and low-bandwidth work (1B) is complete except one recorded
  VoiceOver exception; full WCAG 2.2 AA conformance is not claimed. Boundary
  copy (1C) awaits owner sign-off.

## Implementation and evidence index

Checked 2026-12-14 against `main` @ `8f6c89f`. **Owner role** names the accountable role, not a claim that a named person is currently available: `.github/CODEOWNERS` names only `@abhinavtie2008`, and names in older operational documents are historical until reconfirmed.

| Work package | Owner role | Depends on | Evidence location | Status |
|---|---|---|---|---|
| 0. Baseline and ownership | Owner + Engineering | — | This plan; `v1-checklist.md`; `wp8-pilot-readiness.md` | **DONE** — reconciled 2026-12-04; baseline refreshed 2026-12-14 (documentation only) |
| 1A. Browser journeys | Engineering | 0 | `apps/web/e2e/`; `.github/workflows/ci.yml` | **DONE** — full journey, consent isolation, erasure, export/rate limit, unsupported/parse-failure, owner-isolation and retry journeys. Evidence is the committed spec suite; it was not re-run for the 2026-12-14 documentation reconciliation, and the `e2e` check on the `main` push was skipped (not counted as a pass) |
| 1B. Accessibility, responsive, low bandwidth | Engineering | 0 | `docs/evaluation/accessibility-audit.md`; `low-bandwidth-matrix.md`; `apps/web/e2e/accessibility.spec.ts`; `keyboard-journey.spec.ts`; `packet-print-spacing.spec.ts`; `offline-recovery.spec.ts` | **DONE except one recorded exception (VoiceOver).** *Completed:* axe gates every violation and is zero at every impact on all 11 routes; skip link verified on the consent-gated routes; full keyboard journey except the OS picker, which was covered by the keyboard-only native picker check; 320/390 reflow; Rung 1 Slow 3G measured; print and text-spacing checks pass, and a 140-character value wraps at 320; offline, timeout and error recovery covered for a loaded app shell (failed upload, packet, draft and a never-answered request, each announced and retried); the NVDA 2026.3.2 listen and native picker check were recorded on 6 December 2026, and the vault error alert was heard with the API stopped. *Remaining:* the VoiceOver listen, a dated exception for lack of macOS hardware (owner; expiry "Before G4"). Full WCAG 2.2 AA conformance is **not** claimed; two non-failure design observations (focus ring, dark theme) carry the expiry "Next design pass" |
| 1C. Feature boundaries and content | Owner + Engineering | 0 | `apps/web` copy; `docs/services/`; `portal-permission-register.md` | **AWAITING SIGN-OFF** — engineering items done: image/OCR limitation, provenance, "NOT a submission", neutral dated attestation wording, FAQ upload-limit note. The owner must accept the neutral wording and settle the still-unobserved upload screen (G2 adjacent) |
| 2A. Case and profile erasure | Engineering | 0; owner decision on audit retention | `backend/app/modules/locker`; `backend/app/modules/profile`; `data-map.md` §8 | **DONE (engineering)** — owner-scoped single and collection deletion for cases and profile values, ungated and reachable from the consent gates; tests cover cascade, idempotency, withdrawn consent and cross-user isolation. Audit retention duration stays open |
| 2B. Purpose-route matrix | Engineering | Owner decision on Q1–Q3 | Backend consent tests; `wp8-pilot-readiness.md` | **IMPLEMENTED** — owner adopted the stricter Q1/Q2 reading on 2026-12-05; completion and promotion require both purposes. Reviewer can still choose the single-purpose reading, in which case the extra dependency is removed |
| 2C. Deletion contract | Owner + Engineering | 2A | `retention-policy.md` §3 | **DONE (engineering)** — per-record and collection case/value deletion documented with audit, retry, export/backup effects; audit retention duration remains the owner decision |
| 2D. Account export | Engineering | Product promise decision | `identity/routes.py`; `apps/web/e2e/citizen-flow.spec.ts` | **PARTIAL** — user and consent records only (item 102) |
| 3. Invite-only pilot access | Engineering + Owner | Production config smoke; non-facilitator device | Item 103; `pilot-runbook.md` §2 and G4 | **BUILT; verification pending** — backend, CLI and `/invite` page; local production-config smoke passed 2026-12-05; operator command review done 2026-12-06 (`pilot-runbook.md` §2); host smoke and non-facilitator/off-network sign-in pending, so item 103 stays unticked and G4 open |
| 4A. Host, TLS and key/storage (G3/G5) | Owner + Operator | Item 83 sign-off; G4 | `pilot-runbook.md` G3/G5; ADR-0004 | **DECIDED, NOT BUILT** — Cloudflare Tunnel at rung 2 is a recorded decision for later supervised remote sessions, outside the local-only Phase A scope; not configured or tested; key-copy policy decided 2026-12-06; provisioning and config smoke pending item 83 sign-off |
| 4B. Wipe rehearsal (G6) | Operator + Engineering | Host or throwaway environment | `scripts/wipe_session.py`; `verify_wipe.py`; runbook §5 | **PARTIAL** — 2026-12-06 rung-1 Docker rehearsal passed (DB, blob, invites, session, audit; old cookie 401); host rehearsal plus browser/export/folder checks outstanding |
| 4C. Backup and restore (G7) | Operator + Engineering | Host; key custody | `docs/evaluation/backup-restore-drill.md` | **PARTIAL** — custody/retention decided and a full dump + vault + key drill passed 2026-12-06 at rung 1; host repeat with the approved drive outstanding |
| 4D. Support, forms and incident operations (G8/G9) | Owner + Operator | Owner decisions; private storage | `pilot-runbook.md` §7–§9 | **PARTIAL** — G8 recorded as owner-only asynchronous support; G9 private logs and no-recording decision in place; print and attestation pending |
| 5. Real-data readiness | Owner + Engineering | Explicit approval and applicable reviews | `wp8-pilot-readiness.md`; `threat-model.md`; `data-map.md` | **DEFERRED** — not authorized by this plan |
| 6. Optional post-pilot capabilities | Owner | Evidence and separate decision per feature | ADR-0004/ADR-0006; service packs | **DEFERRED** |

## Workstream 0 — reconcile project state

**Priority:** first, small documentation task. **Can run in parallel with:**
initial test inventory.

1. Recheck remote `main`, open PRs/issues, CI, and active contributor ownership
   at the start of each work package.
2. Refresh the checklist/readiness/runbook statements that are demonstrably
   stale. Keep `v1-checklist.md` labelled historical until its detailed status
   has been verified item by item; do not bulk-copy old checkboxes or test
   counts.
3. The reviewer pack carries its own assessed-baseline stamp; this plan does
   not restate or alter it. Do not add any completed private review responses
   to Git.
4. Make one current implementation/evidence index for the workstreams below:
   owner role, dependency, test/evidence location, and status. Confirm assigned
   owners from the live repo rather than assuming old names remain current.

**Done when:** planning and readiness documents no longer contradict current
code on the items this plan touches; every work package has a confirmed owner
role and evidence location.

**Status (2026-12-14):** done for the two planning documents (`v1-checklist.md`
is deliberately left as a historical snapshot). Statements in other documents
that still disagree with the code are listed in the reconciliation PR and were
not edited here.

## Workstream 1 — user-visible quality and regression coverage

**Priority:** was next engineering work; 1A and 1B are now done as recorded in
the index above, 1C awaits owner sign-off. **Use:** local Compose and synthetic
data. The directives below are the original scope, kept for reference.

### 1A. Browser journeys — DONE

- Inventory existing Playwright/E2E coverage and the CI trigger rules first.
- Automate the critical journey: sign-in in the supported environment, consent,
  synthetic supported-file upload, extraction review/provenance, profile review,
  draft creation and validation, packet export, and case tracking where enabled.
- Add failure/negative journeys: missing or withdrawn consent, unsupported or
  unreadable file, parse failure, cross-account ID access, erasure after
  withdrawal, API error/retry, and session sign-out.
- Assert user-visible results, accessible status announcements and server state
  where appropriate; do not use snapshots/logs that retain participant data.
- Require relevant PR E2E checks to actually run. A skipped push-event E2E job
  must remain labelled skipped, not green evidence.

**Acceptance evidence:** stable browser tests run in CI on relevant PRs; tests
fail on the intended regression when practical; artifacts contain synthetic
data only.

### 1B. Accessibility, responsive use and low bandwidth — done except the VoiceOver exception

- Complete the recorded WCAG 2.2 AA assessment for the four primary pages:
  landing/vault, profile, draft and packet.
- Verify keyboard traversal through upload → review/promote → draft → packet →
  case, including dialog focus, focus return, visible focus, labels and error
  announcements.
- Test phone-sized viewports, zoom/reflow, long strings, slow responses,
  timeouts, offline/error recovery, and retry paths.
- Record findings in the existing evaluation location. Fix covered blockers;
  any exception names the page, criterion, reason and expiry.

**Acceptance evidence:** dated audit and reproducible test notes; covered
blockers fixed or explicitly excepted; automated accessibility checks support,
but do not replace, manual keyboard review.

### 1C. Accurate feature boundaries and content

- Make image/OCR limitations explicit: uploads may be accepted but images cannot
  yet become usable extracted evidence. Ensure UI status and help copy do not
  suggest otherwise.
- Keep extracted values reviewable with source/provenance and uncertainty where
  available. Never frame extraction as an eligibility decision or guarantee.
- Distinguish preparation/export, saving a case record, and filing on a portal.
  Preserve the “NOT a submission” message throughout the journey.
- Verify official-channel guidance against dated official sources. Resolve the
  documented attestation wording conflict before presenting either version as
  current guidance.

**Acceptance evidence:** copy reviewed against actual product behavior and
source records; regression checks for critical trust-boundary text.

## Workstream 2 — privacy-preserving data controls

**Priority:** implement where the technical contract is clear; do not infer a
legal conclusion from the implementation.

1. **Case and profile erasure capability:** add owner-scoped deletion for a case
   (including its case events) and a confirmed profile value. Make the operations
   idempotent, usable after the associated consent has been withdrawn, and
   explicit in the UI. Preserve only the already-defined minimal redacted audit
   behavior; do not silently add retained content.
2. **Purpose enforcement:** tests map each route's reads and writes to its
   purpose gates. The disputed completion/promotion interpretation is an
   explicit owner decision (2026-12-05), not a claim that this plan settles the
   legal interpretation. The same behavior is enforced in the API, web app and
   static demo, with denial and withdrawal tests; if the reviewer chooses the
   single-purpose reading, the extra dependency is removed in all three.
3. **Deletion contract:** document the data removed, any minimal audit record
   that remains, failure/retry behavior, and effects on exports/backups. Test
   cascade boundaries and cross-user isolation.
4. **Account export:** before a portability promise or real-data use, design and
   implement an export that covers the personal data in scope (at minimum the
   account/consent history, profile values and document metadata; decide whether
   document bytes/drafts/cases are included based on the product promise).
   Scope it to the owner, rate-limit it, set private/no-store headers, test
   redaction and make the contents understandable to the user.

**Acceptance evidence:** route-level/API and UI tests; migration/data-copy checks
where schema changes; an export fixture with synthetic data; updated data map and
retention documentation. Retention duration and audit retention must have an
accountable owner decision before automation is enabled.

## Workstream 3 — invite-only pilot access

**Priority:** required before participant access. **Existing decision:** item
103 / D10. **Confirm current assignee before starting.**

- Implement production posture with dev sign-in disabled and an explicit
  pilot-invite feature flag/configuration that fails closed.
- Issue short-lived, single-use invitation tokens; persist only a token hash and
  the minimum session label/expiry/consumption/revocation state.
- Provide host-side issue, revoke and controlled re-issue operations. Avoid
  participant-entered email for this pilot mode, as already specified in the
  recorded decision.
- Create a synthetic identity only when a valid invite is consumed; bind every
  read/write to that identity.
- Test expiry, replay, revocation, wrong host/configuration, rate limiting,
  audit redaction, owner isolation, sign-out and account wipe. Verify production
  rejects dev sign-in even if an environment variable is accidentally enabled.
- Document removal/retirement of the pilot-only mode at close-out; do not evolve
  it into a permanent account system without a separate decision.

**Acceptance evidence:** unit/integration tests, a production-config smoke test,
manual browser journey from a non-facilitator device, and operational commands
reviewed by the operator.

**Status (2026-12-05):** the code path is built — backend model/migration,
issue/consume/re-issue/revoke service, `/auth/mode`, rate-limited JSON consume,
host CLI, and the web `/invite` fragment exchange. Tests cover expiry, replay,
revocation, forced dev sign-in, wrong config, rate limit, audit redaction,
owner isolation, sign-out, account wipe and migration drift; a local
production-config smoke passed 2026-12-05 (health 200, mode closed, docs and
OpenAPI 404, dev-sign-in 404); the operator's command review was done on
2026-12-06 and is recorded in `pilot-runbook.md` §2. The host smoke and a
browser journey from a non-facilitator device off the network remain. Item 103
stays unticked and G4 open
until those two are recorded. Retirement is a close-out task, not a follow-up
feature: delete the flag, routes, CLI, page and table together.

## Workstream 4 — deployment and pilot operations (G3–G9 scope)

This workstream excludes G1 and G2. Completing the engineering tasks below does
not waive or clear them.

### 4A. Host and deployment (G3/G5)

- **Recorded decision (2026-12-05):** rung 2 — the app runs on the operator's
  machine and is reached through a Cloudflare Tunnel during supervised remote
  sessions. This is a later hosting plan: the current Phase A scope is
  local-only with no internet-facing deployment, and the tunnel is not
  configured, built or tested. No VM or managed platform is provisioned. It is a
  deployment boundary, not a SaaS production host; rung 3 and rung 4 remain
  deferred, and rung 3 is revisited only after rung 2's fragility has been
  observed. The bullets below describe what to prepare when a hosting rung is
  approved (item 83); none of it has been done.
- Do not provision participant data on an unselected service.
- Deploy the approved synthetic-pilot configuration with TLS, secrets outside
  the repository, production guards, one backend worker while limits are
  process-local, and documented proxy body/read timeouts.
- Record the database URL, storage directory, encryption-key file location,
  key backup location and operator access. Keep the key outside the vault data
  directory and never commit it or place it in logs.
- Verify the running build, migration path, health checks, CORS/WebAuthn origins,
  cookie security, backup location and shutdown/restart behavior.
- Keep public Pages/demo data isolated; do not use the static demo for
  participant records.

**Acceptance evidence:** deployment record with versions/configuration names
(not secrets), TLS and security-header checks, production guard tests, successful
smoke journey with synthetic data, and a documented rollback/restore path.

### 4B. Wipe rehearsal (G6)

- Rehearse `scripts/wipe_session.py` and the account-deletion path against a
  throwaway synthetic account on the chosen environment. The 2026-12-06 rung-1
  Docker run did the script/DB/blob half; the host run still owns the browser
  profile, export file and external folder.
- Verify database rows, vault files, exported downloads, browser profile/storage,
  and the external pilot folder separately. Confirm precisely which redacted
  audit records remain.
- Record command, timestamp, expected/actual results and any failure/retry. A
  successful script invocation alone is insufficient evidence.
- Update the stale runbook wording that says the wipe script itself is pending.

**Acceptance evidence:** reproducible rehearsal record with no personal data;
failed purge stops the next session until resolved.

### 4C. Backup and restore (G7)

- Complete an end-to-end drill that includes the PostgreSQL database, encrypted
  blob files and encryption key. The 2026-12-01 database-only drill did not
  satisfy this; the 2026-12-06 rung-1 drill does, and the host repeat is the
  remaining acceptance run.
- Demonstrate that restored synthetic documents are readable, ownership and
  references remain consistent, and the service returns safely after restore.
- Access controls, drive encryption, retention/expiry and deletion behavior for
  backup copies are defined in `pilot-runbook.md` §11 (2026-12-06): owner-only
  encrypted drive, sets taken only between sessions, one verified set plus the
  previous until the new restore passes, all destroyed at close-out. The
  2026-12-06 local drill proved the mechanics; the host drill still has to prove
  them with the approved drive.
- If any piece cannot safely be backed up, record the data-loss consequence
  honestly and obtain an explicit owner decision rather than marking G7 done.

**Acceptance evidence:** dated drill record, inventory of what was restored,
verification commands/results, key handling evidence without disclosing the key,
and a documented failure/recovery path.

### 4D. Support, forms and incident operations (G8/G9 + WP11)

- Owner names the support person, channel, hours and escalation/stop-session
  criteria.
- Decide the recording tool and private storage path; use the approved forms,
  record the retention/deletion date, and ensure a participant can take part
  without optional recording where the study design permits.
- Prepare a session log and incident-response runbook for wrong-file upload,
  consent withdrawal, suspected exposure, failed deletion, unavailable service,
  and support escalation. Record incidents without participant data in GitHub.
- Verify the adults-only screen and stop procedure; no minor sessions in this
  plan.

**Acceptance evidence:** tabletop or rehearsal record; named operational owner;
forms and logs stored privately; no credentials or participant material in the
repository.

**Status 2026-12-06:** G8 is recorded in `pilot-runbook.md` §7 as owner-only
asynchronous support, with no in-session support and a private address held
outside the repository. G9 is prepared with a no-recording decision, a private
session log and incident log, and a two-copy form pack. The forms remain draft
until G2, and the owner's print/attestation step is still outstanding.

## Workstream 5 — separate real-data readiness program

**Not part of synthetic-pilot authorization.** Start only after an explicit
owner decision and the separately required reviews/approvals. Technical
preparation can be estimated now, but the gate must not be bypassed.

1. **Storage and key protection:** protect the database and every data store at
   rest; separate data and key custody; define rotation, recovery, access and
   revocation; test backup/restore and deletion together. Existing AES-GCM blob
   encryption is not equivalent to database encryption or host compromise
   protection.
2. **Retention and erasure:** implement scheduled, observable cleanup for
   sessions, orphaned files, application data, logs and eligible audit data.
   Make operations retryable, report failures, and cover backup/processor
   copies. Do not choose arbitrary retention durations in code; use the
   accountable retention schedule.
3. **Production data portability:** finish and test the export contract before
   promising it or accepting data that users may need to retrieve.
4. **Data platform and host:** make the PostgreSQL production cutover, migration
   rollback/backup procedures, host access controls, processor inventory,
   monitoring, secret management, log retention, incident response and TLS
   operational. CI parity is useful evidence but is not a production cutover.
5. **Parser isolation and workload control:** *partly done.* PDF parsing runs
   in a child process (`backend/app/modules/documents/pdf_worker.py`,
   `extraction.py`) with a 20 s soft between-page deadline plus a 10 s grace
   period (hard kill at 30 s), a memory cap (default 1024 MB), a CPU cap, a
   scrubbed environment, an output cap and concurrency 2. Parsing still happens
   inside the upload request. *Remaining* before real, hostile or concurrent
   workloads: queue/retry semantics, idempotency, monitoring and stress/kill
   tests. Use shared rate-limit state before multiple workers/instances.
6. **Data-path review:** recheck how Aadhaar-shaped content, document bytes,
   extracted fields, corrections, logs, audit records, exports, backups and
   deletion interact. No real Aadhaar is authorized by this plan.

**Acceptance evidence:** threat model and data map re-reviewed for the actual
host/data; migration and restore drills; retention/deletion tests; parser stress
and kill tests; export/deletion tests; security review of the deployed boundary;
and explicit owner sign-off on each applicable gate.

## Workstream 6 — optional post-pilot capabilities (not V1 critical path)

These are candidate tracks, not promised features. Start each only with evidence
and a separately recorded scope decision:

- Hindi comprehension layer, with human language review before participant use.
- Additional service packs, beginning with the currently proposed candidate
  only if user evidence supports it.
- OCR or image processing, after deciding it is needed and assessing where
  processing occurs and how errors/data are handled.
- DigiLocker, browser extension, portal adapter, guided fill or submission
  automation. These need their own portal-permission and security reviews; they
  are not authorized here.
- Any AI/LLM or external inference integration. Runtime extraction, validation,
  consent and submission remain non-LLM under this plan.

## Recommended sequence and dependencies

| Order | Work package | Depends on | Can run in parallel with |
|---|---|---|---|
| 0 | Reconcile baseline and confirm ownership | Current `main` | Test inventory |
| 1 | E2E inventory/critical browser journeys | 0 | Accessibility audit |
| 2 | Accessibility, responsive and low-bandwidth assessment | 0 | E2E work |
| 3 | Boundary copy and official-source verification | 0 | 1–2 |
| 4 | Case/profile erasure and purpose-route test matrix | 0; owner decision for disputed policy | 1–3 |
| 5 | Invite-only pilot sign-in, item 103 | Current assignment and config decision | 1–4 |
| 6 | Host and key/storage configuration, G3/G5 | Owner host decision; 5 before participant access | 7 preparation |
| 7 | Wipe rehearsal and complete restore drill, G6/G7 | Test environment and synthetic-only data | 8 setup |
| 8 | Support, forms, incident tabletop, G8/G9 | Owner decisions and private storage | 6–7 |
| 9 | Real-data readiness workstream | Separate explicit decision and required approvals | Design estimates only before approval |
| 10 | Optional post-pilot tracks | Evidence and separate decision per feature | None assumed |

No calendar estimates are asserted here; assign them after confirming contributor
availability and dependency ownership.

## Definition of done for this plan's engineering work

- Each code change is a small PR with tests, security/privacy impact noted, and
  synthetic fixtures only.
- Relevant CI checks pass. A skipped check remains labelled skipped; required
  E2E is run on a relevant PR.
- Migrations are tested against a copy/throwaway database; PostgreSQL parity is
  not described as a production deployment.
- Operational tasks have dated evidence and a named owner; a script existing is
  not equivalent to a rehearsal passing.
- This plan and the relevant runbook/readiness entries are updated when evidence
  changes. Nothing is described as launched, legally approved, or real-data
  ready without the proper human decision.
