# RINAVI build masterplan

**Purpose:** an actionable engineering roadmap for taking RINAVI from the current
code-complete Assist-only V1 to a well-tested, controlled synthetic pilot, then
letting user evidence guide what is built next.

**Baseline checked:** 2026-12-14, `main` at `8f6c89f` (`Update the reviewer brief
and answer sheet for phase A as it now stands (#267)`). The checkout was taken from
`origin/main`; the only open PR was #241 (discovery findings, not part of this
plan) and there were no open issues. On that commit the CI jobs
(backend, backend-postgres, offline-install, web, docker, changes) and the
CodeQL analyses succeeded, and `e2e` was skipped on the push event. A skip is
not a pass. This is a
baseline, not a claim that any pilot gate has passed.

**Scope:** keep the product Assist-only. RINAVI prepares, explains and organizes;
the citizen remains responsible for reviewing and submitting through official
channels. This plan does not grant permission to host participant data, accept
real documents or Aadhaar data, automate portal access, or start a pilot. The
compliance readiness ledger and qualified human review remain authoritative for
those decisions. For the immediate technical/operational backlog, see the
scoped [`v1-execution-plan.md`](v1-execution-plan.md), which intentionally
excludes G1 and G2.

**Phase A scope versus later hosting plans:** the scope currently put forward for
review ([`reviewer-brief.md`](../compliance/reviewer-brief.md)) is **local-only**:
one operator-controlled machine, no internet-facing deployment, adult supervised
volunteers one at a time, synthetic `SPECIMEN` documents, assist-only, typed or
handwritten notes only (no recording) and English only. Remote access, a
Cloudflare Tunnel (ADR-0004 rung 2), a virtual machine and a managed platform are
**later hosting plans**: none is configured, built or tested, and ADR-0004 keeps
anything internet-reachable behind item 83 sign-off. Where this plan says "host"
below, it means those later plans. ADR-0004 and the runbook are not changed by
this plan and still record rung 2 as the decided host; whether the runbook's host
gates apply unchanged to a local-only Phase A is for the owner and the qualified
reviewer to settle.

## Executive direction

RINAVI has a substantial V1 foundation already: nine backend modules, one
Delhi income-certificate service pack, deterministic extraction, consent,
profile and draft workflows, case tracking, a Next.js app, a local Compose demo,
PostgreSQL CI coverage, and security controls. The next stage is **quality and
controlled-use readiness, not broad feature expansion**.

Build in this order, with discovery preparation and evidence-gathering running
in parallel with code-quality work where the approved research process allows:

1. Reconcile stale planning and compliance-document baselines with current
   `main`. *Planning documents reconciled 2026-12-14; repeat at the start of each
   work package.*
2. Product-quality work: browser journey coverage, accessibility,
   mobile/responsive and low-bandwidth usability, and accurate
   unsupported-file/help messaging. *Browser journeys are DONE; accessibility,
   responsive and low-bandwidth work is complete except one recorded VoiceOver
   exception; boundary copy (1C) awaits owner sign-off. See Phase 1.*
3. Run discovery using synthetic material; prioritize changes from evidence
   rather than assumptions. Discovery is not postponed until the UI is polished.
4. Invite-only pilot sign-in is **built** (item 103); the host smoke and a
   sign-in from a non-facilitator device off the network are still pending.
   Then complete the operational and deployment gates for a controlled
   **synthetic** pilot; none is cleared by this plan.
5. Use pilot findings to decide whether localization, another service pack, OCR,
   or other capabilities deserve a separate proposal.
6. Treat real documents and any expansion of portal access as later, separately
   gated programs—not as automatic consequences of a successful synthetic pilot.

## Phase 0 — establish an accurate working baseline

**Goal:** make contributors and reviewers plan against the code that is actually
on `main`.

- Refresh the planning and readiness references and the test-count or commit
  references that no longer match current `main`. `v1-checklist.md` is
  preserved as a historical snapshot and is not rewritten; verify its entries
  against current evidence before reuse.
- The reviewer pack carries its own assessed-baseline stamp. This plan neither
  restates nor alters it; the stamp changes only when the pack itself is
  revised. Verify the pack's questions against the current brief, data map,
  threat model, runbook and code when it is next maintained. Keep completed
  reviewer responses private; only the blank template belongs in the repository.
- Correct factual drift found during that pass. For example, distinguish the
  **manual between-session wipe** from the **missing automated retention
  sweep**; do not call the former an automatic sweep.
- Record active owners, dependencies, and evidence for each open build item.
  Do not rely on historical test counts or treat a skipped check as passing.

**Exit:** the planning documents identify one current baseline and each remaining
item has an owner, dependency, and test/evidence expectation. This is a
reconciliation task, not a change to legal or product policy.

**Status (2026-12-14):** the planning documents now share one baseline
(`8f6c89f`). Statements in other documents that still disagree with the code are
listed in the reconciliation PR; they are outside this documentation-only task.

## Phase 1 — the unblocked product-quality slice (1A DONE; 1B complete except one exception; 1C awaiting sign-off)

Do this with synthetic fixtures and the local stack. Keep the existing service
scope; do not add a second service or portal integration in this phase.

### 1A. Browser journeys and regression protection — DONE

**Status (2026-12-14): DONE.** Evidence is the committed Playwright suite in
`apps/web/e2e/` (citizen flow incl. mobile, document boundaries, journey
resilience, keyboard, keyboard journey, low bandwidth, offline recovery,
accessibility, print/text spacing) and the `e2e` job in `.github/workflows/ci.yml`.
The suite was not re-run for this documentation-only reconciliation, and the
`e2e` check on the `main` push was **skipped**, which is not counted as a pass.
The bullets below are the original scope, kept for reference.

- Expand automated browser coverage for the core citizen path: sign in, consent,
upload a synthetic supported document, inspect extracted values and provenance,
  promote/review profile values, create and validate a draft, export the
  non-submission packet, and track a case where current consent permits it.
- Cover important negative paths: consent absent/withdrawn, unsupported or
  unreadable files, parse failure, owner-isolation (another user's IDs),
  deletion after consent withdrawal, and recoverable API errors.
- Assert user-visible outcomes and accessible status/error announcements, not
  only that a page rendered. Avoid screenshots or logs containing personal data.
- Make CI's E2E skip condition explicit in the gate documentation. A skipped
  push-run is neither a failure nor proof that E2E passed; PR journey checks
  must run on relevant changes.

**Exit:** deterministic synthetic journeys cover the critical success and
failure paths in CI, with all required PR checks green.

### 1B. Accessibility, responsive use, and low-bandwidth behavior — complete except one exception

**Status (2026-12-14):**

- **Completed** (`docs/evaluation/accessibility-audit.md`, `low-bandwidth-matrix.md`):
  axe gating with zero violations on all 11 routes and an empty baseline; the
  keyboard journey, with the OS file picker covered by a keyboard-only native
  picker check; 320 px and 390 px reflow; print and text-spacing checks; offline,
  timeout and error recovery; the NVDA 2026.3.2 listen, recorded 6 December 2026.
- **Remaining exception:** the VoiceOver listen, recorded as a dated exception
  (no macOS hardware; owner; expiry "Before G4"). Full WCAG 2.2 AA conformance is
  **not** claimed. Two non-failure design observations (a thicker focus ring and
  a dark theme) carry the expiry "Next design pass".

The bullets below are the original scope, kept for reference.

- Complete the recorded WP11 accessibility bar: WCAG 2.2 AA review on the four
  primary pages (landing/vault, profile, draft, packet) and keyboard traversal
  through the citizen journey, including dialog focus and focus return.
- Exercise phone-sized layouts, zoom, long strings, slow/failed requests, and
  retry behavior. Keep content usable without relying on color, hover, or a fast
  connection.
- Log findings and evidence in the existing evaluation location. Fix covered
  blockers; any exception must identify the page, criterion, reason, and expiry
  rather than silently lowering the bar.

**Exit:** the recorded accessibility scope is audited and findings are fixed or
explicitly excepted; responsive and failure-state journeys are verified.

### 1C. Make current product boundaries unmistakable

**Status (2026-12-14):** engineering items done; awaiting owner sign-off (see
`v1-execution-plan.md`, row 1C). The bullets below are the original scope.

- In the app, clearly explain that OCR is not configured and images cannot yet
  become usable evidence. The API may accept image uploads, but product copy
  must not imply they were read successfully.
- Keep extraction visibly reviewable: show source/line and confidence where
  applicable; make corrections and unresolved evidence obvious; never present
  deterministic extraction as eligibility advice or a guarantee.
- Review every completion/export/case action for plain-language distinction
  between preparing a packet, saving a case record, and submitting to an
  official portal. Preserve the “NOT a submission” boundary.
- Verify official-channel instructions against dated official sources before
  publishing claims. Resolve the documented attestation-wording discrepancy;
  do not guess or silently copy substantive portal text.

**Exit:** tested copy and interaction states accurately describe supported input,
what the app did, what it did not do, and the citizen's next action.

## Phase 2 — discovery and evidence-led improvements (parallel with Phase 1)

**Goal:** understand the problems users actually have, without using real
personal documents in discovery. Prepare and run this in parallel with Phase 1
where consent, safeguarding, and owner capacity allow; it is not a reason to
postpone the discovery gate until code polish is complete.

- Run the planned discovery study only under the applicable consent and
  safeguarding process. Use synthetic documents for product walkthroughs; do
  not invite participants to upload real documents or credentials.
- Capture baseline, stalls, misunderstandings, trust concerns, and unmet needs
  consistently. Separate observed evidence from facilitator interpretation.
- Rank findings by user harm/severity, frequency, confidence in evidence,
  privacy/security impact, and implementation cost.
- Turn only validated findings into small, independently reviewable work
  packages. Add acceptance criteria and regression tests before implementation.
- Treat additional discovery recruitment, language cohorts, and study recordings
  as operational decisions; code changes cannot substitute for consent or
  completed evidence.

**Exit:** discovery evidence and a prioritized backlog are reviewed by the owner;
no feature is called validated based only on internal preference or synthetic
smoke tests.

## Phase 3 — controlled synthetic-pilot readiness

This phase combines code work with human-owned operational gates. It is **not
cleared by this plan**. The current runbook marks several gates blocked or
pending; recheck them at the time of execution.

### Engineering deliverables

- **Invite-only pilot sign-in (checklist item 103): BUILT; verification
  pending.** Production posture, dev sign-in disabled, short-lived single-use
  invites, no participant-entered email, and host-side issue/revoke/re-issue
  operations are implemented, with expiry, replay, revocation, cross-account
  isolation, rate-limit and audit tests. A local production-config smoke passed
  2026-12-05 and the operator's command review was done 2026-12-06. **Pending:**
  the host smoke and a sign-in from a non-facilitator device off the network;
  until both are recorded item 103 stays unticked and G4 stays open. Retire this
  pilot-only mode at close-out; do not turn it into an unreviewed second
  authentication product.
- **Host deployment (not built).** Phase A is local-only (see Scope above). Any
  hosting-rung configuration (ADR-0004: Cloudflare Tunnel, then a VM or managed
  platform) is added only after the required approvals, including item 83. When
  it is: TLS at the proxy, one backend worker while rate limiting is
  process-local, a known storage location, and tested proxy body/read timeouts.
  Never deploy dev sign-in as the participant login path.
- **Session wipe (G6): PENDING.** The script and its independent verifier exist.
  A local rung-1 Docker rehearsal passed 2026-12-06
  (`docs/evaluation/session-wipe-drill.md`). **Outstanding:** the host
  rehearsal and the manual browser/export/folder checks. Verify all stores
  visible to the operator (database rows, vault files, exported files, browser
  storage/profile, pilot notes) and document precisely what redacted audit
  evidence remains.
- **Backup and restore (G7): PENDING.** A local rung-1 drill passed 2026-12-06:
  dump, vault and key were restored and document bytes matched
  (`docs/evaluation/backup-restore-drill.md`). The 2026-12-01 database-only
  drill did not satisfy the gate. **Outstanding:** the host repeat with the
  approved encrypted drive and production configuration. Backup copies and
  deletion are governed by `pilot-runbook.md` §11.
- **Support, forms and incident operations (G8/G9).** G8 is recorded as
  owner-only asynchronous support. G9 is prepared (no recording, private logs,
  two-copy form pack); printed copies and the owner's attestation are pending.
  Record evidence without participant personal data in the public repository.

### Human/operations gates that remain separate

- Qualified legal/privacy review and any required edits/sign-off (WP2).
- Discovery evidence (WP1), pilot host/deployment (G3), support and recording
  decisions, and completion of the runbook gates G1–G11.
- Adults-only screening remains in force unless a separately reviewed process
  changes it. No real documents, credentials, OTPs, CAPTCHA solutions, or portal
  automation are part of this pilot.

**Exit:** every required gate is rechecked and recorded as cleared or explicitly
accepted by its accountable human owner with a defined reopen trigger. A green
CI run alone does not authorize a session.

## Phase 4 — learn from the pilot, then choose the next product slice

After the synthetic pilot, review usability, task completion, correction rates,
trust, support burden, and failure modes. Do not infer real-world accuracy,
portal outcomes, or time saved on government systems from the synthetic study.

Candidate tracks (each needs evidence and an explicit owner decision):

1. **Hindi comprehension layer:** implement the ADR-0006 scope only after the
   English content is stable, and have a Hindi-fluent human review participant-
   facing text before using it in a non-English session.
2. **Second service pack:** consider domicile certificate first, as the existing
   roadmap proposes, only if discovery/pilot evidence justifies it. Verify the
   process and sources; do not imply coverage of a whole state or all schemes.
3. **OCR/images:** first decide whether image evidence is necessary. If approved,
   evaluate local/on-device or otherwise appropriately governed processing,
   privacy threat model, accuracy/error handling, deletion, accessibility, and
   resource limits before choosing a provider or adding the capability.
4. **Assist improvements:** improve explanations, correction/recovery, and
   evidence handling based on observed friction while keeping eligibility
   decisions advisory and submission manual.

**Exit:** one evidence-backed work package is selected at a time, with scope,
risks, tests, and a recorded decision. “Post-pilot” is not blanket approval for
all candidate features.

## Phase 5 — real-data or wider deployment program (separate approval gate)

Do not start this phase just because the synthetic pilot went well. Before any
real document or broader hosted service, re-open the threat model and complete
all applicable legal, security, operational, and owner decisions. At minimum,
plan and verify:

- documented lawful purpose, consent wording, data map, retention/deletion,
  user rights and qualified review for the actual data and service;
- encryption and access boundaries for the database and all stores, with key
  custody, rotation, recovery, and a tested backup/restore and deletion contract;
- production PostgreSQL configuration, schema migration/recovery, host and
  processor assessment, TLS, proxy limits, log retention, secrets, monitoring,
  incident response, and operator access controls;
- a reliable retention and deletion process across primary data, logs, backups,
  exports, and any processor copies; complete export if portability is promised;
- parser isolation and workload control before larger, hostile, or concurrent
  workloads. **Partly in place:** PDF parsing already runs in a child process
  with a 20 s soft between-page deadline plus a 10 s grace period (hard kill at
  30 s), memory and CPU caps, a scrubbed environment, an output cap and
  concurrency 2, but it still runs inside the upload request. **Remaining:**
  queue/retry semantics, idempotency, monitoring and stress/kill tests; shared
  rate-limit storage before multiple workers/instances;
- a fresh review for any OCR provider, third-party service, analytics, email,
  AI API, DigiLocker, browser extension, portal adapter, or automated access.

Real-data readiness is a human gate with technical evidence, not a feature flag.
No single item here clears it on its own.

## Explicit non-goals for this roadmap

- No runtime LLM for extraction, validation, consent, eligibility, or submission.
- No portal passwords, OTP/CAPTCHA capture, scraping, session access, or
  application submission by RINAVI.
- No real personal documents in development, tests, demo, or discovery materials.
- No second service, OCR provider, browser extension, DigiLocker, or compliance
  resolver until separately justified and reviewed.
- No claim of government affiliation, approval, eligibility, or faster processing.

## Working method and progress reporting

- One small change per PR; tests first for defects and behavior changes.
- Preserve ownership boundaries: engineers implement controls; the owner decides
  scope, hosting, operations, and product trade-offs; qualified reviewers make
  legal/privacy judgments.
- Start every task from synced `main`; check for active PRs/ownership; protect
  contributor work; do not merge or publish a deployment without the owner's
  normal approval.
- Require all relevant CI checks and evidence. Mark skipped checks as skipped,
  not passed. Use synthetic fixtures only.
- Update this plan and the existing checklist/readiness docs in the same change
  when status actually changes; do not copy private legal answers, reviewer
  identity, credentials, or participant records into the repository.

### Immediate next work package

Phase 0 and Phase 1A/1B are done as recorded above (1B with the VoiceOver
exception still open). The remaining work is mostly owner-gated, so pick one
item at a time and keep it small:

1. Close or re-except the VoiceOver exception (expiry "Before G4"); get owner
   sign-off on 1C.
2. Host-side verification, gated on the owner's host decision and on item 83 for
   anything internet-reachable: the G4 host smoke and non-facilitator sign-in,
   and the G6 and G7 host rehearsals.
3. G9 printed copies and attestation; the G8 and G9 record is otherwise in place.
4. Keep preparing WP1 discovery in parallel; G1 and G2 stay open.

Do not start a new service or cross a legal, hosting, real-data, or
portal-access boundary as part of that work.
