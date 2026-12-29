# Definition of done

A change is done when every line below is true, or the PR says plainly which line
is not and why. "Done" here means ready to merge; a *feature* is only shown as
built in [`../product/feature-status.md`](../product/feature-status.md) when it
is merged, tested and covered by evidence.

## Every change

- [ ] The change does one thing and its PR says why.
- [ ] Tests cover the new behaviour; a bug fix has a test that fails without the fix.
- [ ] `scripts/check.sh` exits 0, or the PR names the step that could not run.
- [ ] CI is green on the PR, including the `docker` and CodeQL checks.
- [ ] No real citizen data, credentials or documents appear anywhere in the diff,
      the PR text or the CI output.
- [ ] Documents the change makes wrong are updated (README, ADR, compliance page,
      runbook, feature status).
- [ ] Anything a user, operator or reviewer would notice has a line under
      *Unreleased* in [`CHANGELOG.md`](../../CHANGELOG.md).

## Also, for a change that touches data, consent or portals

- [ ] Consent: the feature asks for a purpose-scoped permission first, and works
      or fails closed when the permission is withdrawn.
- [ ] Erasure: deleting a document or the account still removes what the change
      stores.
- [ ] Logs and audit: no document text, names or identifiers reach logs or the
      audit trail ([`../compliance/data-map.md`](../compliance/data-map.md)).
- [ ] Restricted identifiers (Aadhaar) are not stored, echoed or logged.
- [ ] The change does not log in to a portal, handle an OTP or CAPTCHA, scrape,
      or submit. If it moves a boundary, an ADR and the
      [portal permission register](../compliance/portal-permission-register.md)
      are updated first.
- [ ] The threat model ([`../compliance/threat-model.md`](../compliance/threat-model.md))
      is updated if a new risk appears.

## Also, for a change to what citizens see

- [ ] Works by keyboard and at 320 px width; errors are plain-language and
      announced. See [`../evaluation/accessibility-audit.md`](../evaluation/accessibility-audit.md).
- [ ] The static demo under `docs/` matches, or the PR says why it does not.
- [ ] Wording does not imply government approval, speed or a guaranteed outcome.

## Also, for a change to the database

- [ ] An Alembic migration exists and is checked on both SQLite and PostgreSQL
      (`alembic check` is part of the gate); an irreversible one says so.
- [ ] Rollback is described in the PR.

## Evidence

Claims of "tested" name the command and its result. Work that cannot be shown by
a test (a drill, an audit, a legal review) leaves a dated record under
[`../evaluation/`](../evaluation/) or [`../compliance/`](../compliance/), and
the PR links it.
