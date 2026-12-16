# Changelog

All notable changes to RINAVI are recorded here, newest first. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

RINAVI is pre-release: there are no version numbers or releases yet, only `main`
(see [SECURITY.md](SECURITY.md)). Until the first tagged release, entries sit
under *Unreleased* and are grouped by theme. Pull requests add a line here when
they change something a user, an operator or a reviewer would notice
([contributing guide](CONTRIBUTING.md)).

## Unreleased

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
- The application draft page is clearer to review and finish. Every field says
  whether its value is from your profile or entered by you, states its required
  status and date/number format up front, and ties its error to the field. A
  progress panel and a linked list of what is left jump straight to each problem;
  typed but unsaved text is flagged (Enter saves a field, Save all changes saves
  every one, and the browser warns before the tab closes). The page explains why a
  field was or was not pre-filled (profile storage off, or the profile value not
  yet confirmed) and, when a value cannot be checked against the profile, offers
  "Use profile value" or "Clear and enter it myself" through the existing field
  endpoints. A final review lists every value with its source, the evidence and the
  declaration before Finish. Web app only: no endpoint, consent or validation-rule
  changes.
- A citizen can use their own value instead of a profile-filled one inside a
  draft. "Use my own value instead" unlocks the field; saving sends an explicit
  `override_profile` flag on the existing field endpoint, and a value that differs
  from a confirmed profile value can be kept with "Keep my value". An override
  must differ from the profile value, is still format-checked, is not sticky
  (ordinary typing keeps the source-linked check), survives Refresh from profile,
  and can be undone with "Use profile value". The export and the locker packet say
  "entered by you, instead of your profile". The profile, consent, audit trail and
  retention are unchanged; this relaxes the draft's "bound values stay
  source-linked" rule only for a choice the citizen makes.
- Draft validation for the Delhi Income Certificate is now backed by a written
  evidence register (`docs/services/delhi-income-certificate-validation.md`). Two
  checks were built: a date of birth in the future is a hard error
  (`date_in_future`, a calendar fact with a day of clock slack), and a name the
  citizen kept instead of the profile's, when it differs, shows a non-blocking
  "worth checking" note citing the Revenue Department page that says the
  applicant name should match the Aadhaar card. Advisories come back in a new
  `advisories` list on the draft, never block finishing, and are not stored. Other
  candidates (income units, income-evidence requirement, permanent-address proof,
  upload size, age and income limits) are documented as not built because the
  official pages are silent, conflicting or about a different certificate. No
  change to the pack, consent, retention or the audit trail.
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
