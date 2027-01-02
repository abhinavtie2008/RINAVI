# Changelog

All notable changes to RINAVI are recorded here, newest first. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

RINAVI is pre-release: there are no version numbers or releases yet, only `main`
(see [SECURITY.md](SECURITY.md)). Until the first tagged release, entries sit
under *Unreleased* and are grouped by theme. Pull requests add a line here when
they change something a user, an operator or a reviewer would notice
([contributing guide](CONTRIBUTING.md)).

## Unreleased

### Tooling

- RINAVI Bot foundation in `apps/bot`: strict fail-closed config, finding and
  CI models, redacting audit logger, read-only mock adapter and an offline
  fixture report. It has no live GitHub access and writes nothing.
- `codacy-sync --dry-run` in RINAVI Bot reports default-branch Codacy findings
  without importing them; live reads are off until switched on.
- Owner-gated Codacy issue sync in RINAVI Bot, off by default; it needs a GitHub
  App that is not registered.
- RINAVI Bot read-only PR summary, dependency and CI diagnosis reports, kept as
  workflow artifacts; nothing is posted or re-run.
- RINAVI Bot local reports that gather existing security alerts, describe
  Dependabot PRs and audit documentation; compliance differences are only flagged.
- RINAVI Bot read-only `/rinavi` commands for listed maintainers, next-task and
  triage suggestions, and scheduled daily and weekly reports; no comment is
  posted and nothing is written.
- RINAVI Bot owner-approved draft-PR repair of broken documentation links, off by
  default; it cannot merge or mark a PR ready.

### Privacy and safety

- New and refreshed drafts pre-fill from the profile only while profile storage
  is allowed; existing draft values stay, and allowing it again restores
  pre-filling. Nothing is deleted (backend and demo).
- `scripts/scan_restricted_values.py` counts Aadhaar-shaped values stored before
  #240 (read-only, counts per table and column, never a value); the demo scrubs
  its own saved state when it loads.
- An Aadhaar-shaped number is never persisted inside another extracted field, in
  the backend or the demo (#240).
- Audit events store only the detail keys listed for their action; an unlisted
  key is dropped (names logged, never values) and a test fails if a call site
  writes one.
- Audit details redact identifying dictionary keys and float values (#250).
- Documents are parsed in a killable, memory-capped child process (#235).

### Fixed

- Concurrent requests to the same draft, profile, case, consent or session are
  serialised, so acknowledged writes are no longer lost (#243).
- Income extraction keeps other minus signs, currencies, periods and wrapped
  qualifiers at low confidence (#244).
- Preflight: dump hashes cannot clear the document gate, and impossible record
  dates are rejected (#242).
- The web app saves typed edits before Preview or Finish, and list pages show a
  separate error for each failed load (#245).
- A document that needs attention after a failed retry no longer offers the
  extracted fields from its earlier read (they are kept and replaced on the next
  successful read).
- A draft refresh adopts a value the profile now confirms exactly (#248).
- Passkeys: audit by credential row id and a 64-bit sign counter, for PostgreSQL
  (#249).
- The catalog loader validates form field types strictly, and the services page
  shows an explicit empty state (#251).
- The static demo refuses changes the browser cannot store and rejects impossible
  dates (#254).
- The access log keeps working under the redaction filter, and a failed account or
  document erasure is logged (#238, #239).

### Operations and tooling

- CI proves the hashed lock installs offline from a wheelhouse, with the package
  index off (`scripts/check_offline_install.py`, job `offline-install`; not a
  required check).
- Design note for write safety with more than one worker (proposal only, nothing
  implemented): `docs/architecture/multi-worker-concurrency.md`.
- Retention: one runner for dead sessions, unused invites and orphaned files
  (#234).
- Pilot deployment configuration as code, with a closed-shape probe and drift
  checks; reverse proxy prepared (#236, #237).
- `dev.sh` reports a failed server's status and stops only the servers it started
  (#247, #253); drill output is written atomically with timeouts (#247).
- Dependency locks: the Python build backend is hash-locked (#252).
- Contributor workflow: contributing guide, definition of done, feature status,
  module registry and a research issue template.
