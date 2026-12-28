# RINAVI Phase A — Owner Operational Decision Record

- **Decision owner:** Project owner.
- **Confirmation date:** 2026-12-28.
- **Scope:** Phase A local-only synthetic pilot.
- **Status:** Owner decisions confirmed; implementation and applicable legal review pending.

## Decisions

### OPS-04 — Support model

The owner confirms:

- One owner-operated asynchronous support channel through a private mailbox.
- Monday–Friday, 10:00–18:00 IST.
- First response by the next working day.
- No in-session support.
- No document, photograph of a document, identity number, password, OTP or CAPTCHA intake.
- No remote access to participant devices.
- The private mailbox address must never appear in GitHub.

### OPS-05 — Second failed account deletion

The owner confirms:

- One retry is permitted after the first failed account deletion.
- If the second attempt fails, stop the session and pilot operations.
- Do not admit another participant.
- Record the incident in the private incident log.
- Resume only after the cause is resolved and the deletion is independently verified using the existing verifier.

### OPS-06 — Failed storage deletion

The owner confirms:

- Never manually delete the participant's storage directory while corresponding database rows remain.
- Stop and investigate the storage fault.
- Retry the documented wipe process after resolving the cause.
- Run the independent wipe verifier.
- Do not continue until a clean result is obtained.

### OPS-07 — Incident records

The owner confirms:

- One private incident log outside the GitHub repository.
- Record incident reference, date, severity, actions taken and resolution.
- Do not put participant details or personal data into public repository records.
- Public incident reporting, where necessary, must be strictly anonymised and approved.

### OPS-08 — Independent incident review

The owner confirms:

- Significant incidents should receive independent review where practical.
- No second reviewer is currently appointed.
- Owner-only incident handling remains the actual current arrangement.
- Do not claim that independent oversight currently exists.
- The appointment and escalation arrangement remain an outstanding governance dependency.

## Decision is not implementation

These are confirmed owner operational decisions. They do not, by themselves:

- Change legal consent.
- Change retention policy.
- Change encryption or authentication.
- Modify the approved local-only architecture.
- Constitute qualified legal approval.
- Clear G4, G6, G7, G8 or G9.
- Authorise participant sessions.

This record does not rewrite the current pilot runbook, consent documents or
compliance ledger, and does not change the state in which any gate is recorded
there. A later, separately reviewed pull request will align the applicable
operational procedures with these decisions. Until then, those procedure
documents have not been updated to reflect this record.

## Traceability

Documents on `main`:

- [Pilot runbook](../compliance/pilot-runbook.md) (`docs/compliance/pilot-runbook.md`)
- [WP8 pilot readiness ledger](../compliance/wp8-pilot-readiness.md) (`docs/compliance/wp8-pilot-readiness.md`)

Reports that, on 2026-12-28, exist **only on open pull-request branches, not on
`main`**. The links are pinned to the commit current on that date.

- [G8 incident-response and support tabletop](https://github.com/abhinavtie2008/RINAVI/blob/709f727775af681cede19dc17a43aa29f572eaed/docs/evaluation/g8-incident-support-tabletop-2026-12-27.md)
  (`docs/evaluation/g8-incident-support-tabletop-2026-12-27.md`), open
  [PR #287](https://github.com/abhinavtie2008/RINAVI/pull/287)
- [G9 participant paperwork reconciliation](https://github.com/abhinavtie2008/RINAVI/blob/a862cccdc425c5dc7f73136e340b2392d9661a46/docs/evaluation/g9-paperwork-reconciliation-2026-12-27.md)
  (`docs/evaluation/g9-paperwork-reconciliation-2026-12-27.md`), open
  [PR #290](https://github.com/abhinavtie2008/RINAVI/pull/290)
