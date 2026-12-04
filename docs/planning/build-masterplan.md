# RINAVI build masterplan

**Purpose:** an actionable engineering roadmap for taking RINAVI from the current
code-complete Assist-only V1 to a well-tested, controlled synthetic pilot, then
letting user evidence guide what is built next.

**Baseline checked:** 2026-12-04, `main` at `9318fe0` (`docs(compliance): add a
fillable reviewer answer sheet (#203)`). Local `main` was clean and matched
`origin/main`; GitHub showed no open PRs or issues. The main commit had 15 check
runs: 14 successful and `e2e` skipped on the push event. This is a baseline, not
a claim that all pilot gates have passed.

**Scope:** keep the product Assist-only. RINAVI prepares, explains and organizes;
the citizen remains responsible for reviewing and submitting through official
channels. This plan does not grant permission to host participant data, accept
real documents or Aadhaar data, automate portal access, or start a pilot. The
compliance readiness ledger and qualified human review remain authoritative for
those decisions. For the immediate technical/operational backlog, see the
scoped [`v1-execution-plan.md`](v1-execution-plan.md), which intentionally
excludes G1 and G2.

## Executive direction

RINAVI has a substantial V1 foundation already: nine backend modules, one
Delhi income-certificate service pack, deterministic extraction, consent,
profile and draft workflows, case tracking, a Next.js app, a local Compose demo,
PostgreSQL CI coverage, and security controls. The next stage is **quality and
controlled-use readiness, not broad feature expansion**.

Build in this order, with discovery preparation and evidence-gathering running
in parallel with code-quality work where the approved research process allows:

1. Reconcile stale planning and compliance-document baselines with current `main`.
2. Start the unblocked product-quality work: browser journey coverage,
   accessibility, mobile/responsive and low-bandwidth usability, and accurate
   unsupported-file/help messaging.
3. Run discovery using synthetic material; prioritize changes from evidence
   rather than assumptions. Discovery is not postponed until the UI is polished.
4. Implement the already-decided invite-only pilot sign-in when its documented
   sequencing condition is met, then complete the operational and deployment
   gates for a controlled **synthetic** pilot.
5. Use pilot findings to decide whether localization, another service pack, OCR,
   or other capabilities deserve a separate proposal.
6. Treat real documents and any expansion of portal access as later, separately
   gated programs—not as automatic consequences of a successful synthetic pilot.

## Phase 0 — establish an accurate working baseline

**Goal:** make contributors and reviewers plan against the code that is actually
on `main`.

- Refresh the dated V1 checklist, readiness references, review-pack stamps, and
  test-count or commit references that no longer match current `main`.
- Specifically re-stamp `reviewer-answer-sheet.md` (it names `8c51d07`; the
  current baseline is `9318fe0`) and verify its questions against the current
  brief, data map, threat model, runbook and code. Keep completed reviewer
  responses private; only the blank template belongs in the repository.
- Correct factual drift found during that pass. For example, distinguish the
  **manual between-session wipe** from the **missing automated retention
  sweep**; do not call the former an automatic sweep.
- Record active owners, dependencies, and evidence for each open build item.
  Do not rely on historical test counts or treat a skipped check as passing.

**Exit:** the planning documents identify one current baseline and each remaining
item has an owner, dependency, and test/evidence expectation. This is a
reconciliation task, not a change to legal or product policy.

## Phase 1 — finish the unblocked product-quality slice (next engineering work)

Do this with synthetic fixtures and the local stack. Keep the existing service
scope; do not add a second service or portal integration in this phase.

### 1A. Browser journeys and regression protection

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

### 1B. Accessibility, responsive use, and low-bandwidth behavior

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

- Implement the already-recorded invite-only pilot sign-in decision (checklist
  item 103): production posture, dev sign-in disabled, short-lived single-use
  invites, no participant-entered email for the synthetic session, and host-side
  issue/revoke/re-issue operations. Include expiry, replay, revocation,
  cross-account isolation, rate-limit, and audit tests. Retire this pilot-only
  mode at close-out as planned; do not turn it into an unreviewed second
  authentication product.
- Add/verify the chosen host's deployment configuration only after the required
  approvals. Use TLS at the proxy, one backend worker while rate limiting is
  process-local, a known storage location, and tested proxy body/read timeouts.
  Never deploy dev sign-in as the participant login path.
- Rehearse the session wipe and verify all stores visible to the operator:
  database rows, vault files, exported files, browser storage/profile, and pilot
  notes or recordings. Document precisely what redacted audit evidence remains.
- Complete a backup/restore drill if restore is promised or required by the
  gate. Include encrypted document blobs **and the encryption key**; verify how
  user deletion interacts with backup copies and their eventual expiry. The
  existing runbook marks G7 pending, so do not report it complete based on a
  database-only drill.
- Add/verify incident-response steps and the support channel/owner, plus the
  final participant-facing forms and session log. Record evidence without
  participant personal data in the public repository.

### Human/operations gates that remain separate

- Qualified legal/privacy review and any required edits/sign-off (WP2).
- Discovery evidence (WP1), pilot host/deployment choice, support and recording
  decisions, and completion of the runbook gates G1–G9.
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
- parser isolation/killable execution and resource controls before larger,
  hostile, or concurrent workloads; shared rate-limit storage before multiple
  workers/instances;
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

Start with **Phase 0 plus Phase 1A/1B**, while preparing WP1 discovery in
parallel: reconcile the stale baseline, then run a focused browser-journey and
accessibility/low-bandwidth assessment against the current local synthetic demo.
Produce failing tests or an evaluation record for concrete gaps, then fix them
in small PRs. Do not start a new service or cross a legal, hosting, real-data,
or portal-access boundary as part of that work.
