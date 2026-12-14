# Feature status

One honest inventory of what RINAVI does today, what is only partly there, and
what is planned or deferred. If this page and another document disagree, the
code and its tests win; fix this page in the same PR that changes the feature.

**Last reconciled:** 2026-12-12 against `main`, from the README, the V1
checklist, the execution plan and the code. The detailed history is in
[`../planning/v1-checklist.md`](../planning/v1-checklist.md) (a dated snapshot, not
a live tracker); the forward sequence is in
[`../planning/build-masterplan.md`](../planning/build-masterplan.md).

| Status | Meaning |
|---|---|
| **Built** | Merged, tested in CI, and behaving as described |
| **Partial** | Part of it is built; what is missing is named |
| **Planned** | A direction the project intends to take. **Nothing is built.** |
| **Deferred** | Deliberately left out of V1, with the trigger that reopens it |

V1 is **Assist-only** and **synthetic-data only**: RINAVI prepares and explains,
the citizen submits on the official portal, and real documents stay out until the
legal and privacy review and the security gate clear
([ADR-0003](../architecture/decisions/0003-v1-module-scope.md),
[wp8-pilot-readiness](../compliance/wp8-pilot-readiness.md)).

## Built

| Capability | What it does | Where to look |
|---|---|---|
| Sign-in and passkeys | Dev sign-in for local work, WebAuthn passkeys, session cookies | `backend/app/modules/identity`, `backend/tests/integration/test_passkeys.py` |
| Consent, deny-by-default | Purpose-scoped permissions checked before any feature touches data; withdrawal takes effect immediately | `backend/app/modules/consent` |
| Document vault | PDF and text upload, processing states (`processed`, `needs_attention`), retry, delete; stored files are AES-GCM encrypted only when a storage key is configured (the pilot configuration requires one; the Docker demo sets none) and the database is not encrypted by the application; PDFs are parsed in a memory-capped child process | `backend/app/modules/vault`, `documents` |
| Extraction | Deterministic field extraction with confidence and `line N` locators; an Aadhaar-shaped number is never stored in a profile, draft, packet, log or in another field's value | `backend/app/modules/documents`, [`../compliance/data-map.md`](../compliance/data-map.md) |
| Profile review | Promote, review, correct and confirm values; every value keeps its source and goes stale if the source is deleted | `backend/app/modules/profile` |
| Service catalog | One versioned, source-linked pack: Delhi e-District income certificate | `catalog/`, [`../services/`](../services/) |
| Application drafts | Confirmed profile values seed drafts; deterministic checks leave missing evidence unresolved; export is a copy-ready packet, never a submission | `backend/app/modules/applications` |
| Application locker | Freeze a completed packet, track its journey with your own notes and reference numbers, re-apply with earlier evidence | `backend/app/modules/locker` |
| Erasure | Deleting a document or the account works even after consent is withdrawn and removes the stored files | `identity`, `vault`, [`../evaluation/`](../evaluation/) |
| Redacted audit trail | Account activity is logged; document contents and personal details never reach it | `backend/app/modules/audit`, `backend/app/core/redaction.py` |
| Aadhaar-shape scan | Read-only check for twelve-digit values stored before #240; counts only, exit 1 if found; run before a pilot, remediation is an owner decision | `backend/app/modules/retention/restricted_scan.py`, `scripts/scan_restricted_values.py` |
| Retention runner | One command clears dead sessions, unused invites and orphaned files (run by hand; no scheduler) | `backend/app/modules/retention`, `scripts/run_retention.py` |
| Web app | Next.js app for the whole flow, with unit tests and browser journeys (keyboard, mobile, low bandwidth, failure recovery) | `apps/web`, `apps/web/e2e` |
| Local demo | `docker compose up` runs the full stack on PostgreSQL; a smoke script walks the citizen flow | `infra/compose`, `scripts/smoke_demo.py` |
| Static browser demo | A second, browser-only implementation for GitHub Pages; synthetic data only, kept in step by a CI check | `docs/*.html`, `scripts/check_demo_sync.mjs` |
| Quality gate | `scripts/check.sh` mirrors CI: audits, ruff, pyright, tests on SQLite and PostgreSQL, eslint, tsc, vitest, build | `scripts/check.py`, `.github/workflows/ci.yml` |

## Partial

| Capability | Built | Still missing |
|---|---|---|
| Account export | The Account screen downloads the account record and permissions; account deletion works | The file holds only the user and consent records, not documents or profile values, so "take your data with you" is not yet true (checklist items 20, 65) |
| Invite-only pilot sign-in | Backend, operator command and the `/invite` page (single-use, 15-minute invites) | Verification on a production configuration from a non-facilitator device (checklist item 103) |
| Accessibility | axe, keyboard-only, mobile and NVDA checks are recorded | A VoiceOver listen: no macOS hardware, recorded as a dated exception ([audit](../evaluation/accessibility-audit.md)) |
| Wipe between sessions (G6) | Scripts, and a local Docker rehearsal that passed | A rehearsal on the pilot host |
| Backup and restore (G7) | Policy decided; a full local dump, vault and key drill passed | A drill on the pilot host |
| Pilot deployment | Configuration as code (`compose.pilot.yaml`, reverse proxy, checks) | Nothing is provisioned or started; that waits for the legal review sign-off ([ADR-0004](../architecture/decisions/0004-pilot-hosting-ladder.md)) |
| Rate limiting | Per-IP, per-session and per-route limits | Single worker only; the default store is per-process memory |

## Planned (not built)

These are the project's intended directions. None of them is served by the app,
and each one waits on its own gate. See [`modules.md`](modules.md).

| Track | Notes |
|---|---|
| Second service pack | Domicile certificate first, then others, each behind its own evidence gate (checklist item 86). A draft pack exists under `catalog/candidates/` with no way to reach the app, because the loader reads only `catalog/services/`; promoting one is a separate pull request |
| Resolve | Error taxonomy and recovery playbooks, advisory only (item 88; [`../services/error-taxonomy.md`](../services/error-taxonomy.md)) |
| Guided-fill browser extension ("Companion") | Restricted extension and one permitted portal adapter; needs an approved portal-permission register and its own security review (item 87) |
| Hindi comprehension layer | Decided in [ADR-0006](../architecture/decisions/0006-localisation.md); not built (item 100) |
| Compliance resolver | A read-only readiness projection; post-pilot (item 66) |
| DigiLocker integration | Needs partner approval and legal review (item 89) |

## Deferred

| Capability | Reopens when |
|---|---|
| OCR (images are accepted but wait with `needs_attention`) | An evidence requirement needs image documents (item 70) |
| Async or worker-based processing | Real documents or slow uploads (items 33, 69) |
| PostgreSQL production cutover | Real data (item 67; PostgreSQL parity is already tested in CI) |
| Object storage and full encryption design | Real documents (item 64) |
| Pagination and fetch timeouts, other polish | Named by a future work package (item 71) |

## What is not on this page

The legal and privacy review, the discovery interviews and the host decisions
are gates, not features; their state is in
[`../compliance/wp8-pilot-readiness.md`](../compliance/wp8-pilot-readiness.md) and
[`../planning/v1-execution-plan.md`](../planning/v1-execution-plan.md).
