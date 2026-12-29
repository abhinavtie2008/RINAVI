# Contributing to RINAVI

Thank you for helping. This page is the short version of how work gets into
`main`. The commands and the layout are in the [README](README.md); this page
covers the rules around them.

## Ground rules

These are product boundaries, not style preferences. A change that crosses one
needs a recorded decision first (an ADR under
[`docs/architecture/decisions/`](docs/architecture/decisions/) and, for portal
or data questions, the matching page under [`docs/compliance/`](docs/compliance/)).

- **Synthetic data only.** No real citizen documents, Aadhaar numbers, portal
  credentials, OTPs, private test fixtures or production keys in code, tests,
  issues, discussions, PR text, screenshots or CI logs. Use specimens and
  sanitised output.
- **Assist-only.** RINAVI prepares and explains; the citizen submits on the
  official portal. No submission, portal login, CAPTCHA or OTP handling, scraping or
  automated fill. (See [ADR-0003](docs/architecture/decisions/0003-v1-module-scope.md)
  and the [portal permission register](docs/compliance/portal-permission-register.md).)
- **Deny-by-default consent.** Every feature that touches data asks for
  purpose-scoped consent first, and erasure must keep working after consent is
  withdrawn.
- **No claims we cannot back.** Nothing implies government approval, faster
  processing or a guaranteed outcome, and a planned feature is never described
  as built. [`docs/product/feature-status.md`](docs/product/feature-status.md)
  is the one place that says what is built.
- **Nothing internet-reachable** until the legal and privacy gate clears
  ([ADR-0004](docs/architecture/decisions/0004-pilot-hosting-ladder.md)).

Vulnerabilities go through the private route in [SECURITY.md](SECURITY.md), not
a public issue.

## Set up

Requirements: Python 3.14, Node.js 24, and Docker for the PostgreSQL half of the
gate. From the repository root:

```bash
scripts/bootstrap.sh   # venv, Python and Node dependencies
scripts/dev.sh         # backend on :8000, web on :3000
scripts/check.sh       # the same steps as CI's backend, backend-postgres and web jobs
```

On Windows use Git Bash for `bootstrap.sh` and `dev.sh`, and
`.\scripts\check.ps1` for the gate. The README's "Quality gate" section says
what the gate does and does not cover.

## Changing the code

1. **Start from an issue** when the work is more than a small fix, so the
   reason is written down. Use the templates: bug report, feature request, or
   research proposal.
2. **Branch from an up-to-date `main`**, one focused change per branch. Name it
   for the task, with a type prefix: `feat/`, `fix/`, `docs/`, `chore/`,
   `ci/` or `test/`, for example `fix/document-upload-errors`.
3. **Write the test with the change.** A bug fix comes with a test that fails
   without it. Backend tests live in `backend/tests/`, web tests next to the
   code in `apps/web/src/`, and the browser journeys in `apps/web/e2e/`.
4. **Run `scripts/check.sh`** (or say in the PR which step you could not run and
   why). A green local run speaks for CI's `backend`, `backend-postgres`,
   `web` and `bot` jobs only; the `docker` and `e2e` jobs run on the PR.
5. **If you add a service pack field or change extraction**, keep the static
   demo in step: `node scripts/check_demo_sync.mjs` must stay green
   ([`docs/README.md`](docs/README.md) explains the mirror).
6. **Update the documents your change makes wrong**, including the
   [feature status](docs/product/feature-status.md) when something moves between
   built, partial, planned and deferred, and add a line under *Unreleased* in the
   [CHANGELOG](CHANGELOG.md) for anything a user, operator or reviewer would notice.

The full checklist for calling a change finished is in the
[definition of done](docs/development/definition-of-done.md).

## Pull requests

- Fill in the [PR template](.github/pull_request_template.md) completely: what
  changed and why, the linked issue, what you ran and what it printed, the
  security and privacy checklist, and how to roll it back.
- Keep the title short and specific, in the imperative, for example
  `Passkeys: audit by credential row id`. The title becomes the commit message.
- **Merging.** `main` takes **squash merges only**, from a branch that is up to
  date with `main`. The required checks are `backend`, `web`,
  `backend-postgres`, `docker` and the three CodeQL `Analyze` checks, and one
  approval from a code owner ([`.github/CODEOWNERS`](.github/CODEOWNERS)) is
  needed. Force-pushes and deletion of `main` are blocked. If `main` moves
  while a PR waits, rebase it and push with `--force-with-lease`.
- Reviewers: read the diff for the ground rules above first, then for
  correctness. Ask for evidence (a test, a command output) rather than
  assurance.

## Labels and milestones

| Group | Labels |
|---|---|
| Kind | `bug`, `enhancement`, `documentation`, `type:research`, `chore`, `dependencies` |
| Priority | `priority:P0` (stop), `priority:P1` (next), `priority:P2` (normal), `priority:P3` (low) |
| Module | `module:documents`, `module:companion`, `module:intelligence`, `module:resolve`, `module:professional`, `module:readyqueue` |
| Scope | `scope:v1`, `scope:future` |
| Gate | `blocked:legal` (waiting on legal review or approval) |
| Area (older) | `area:backend`, `area:web`, `area:security`, `accessibility` |

The module labels name the product tracks in
[`docs/product/modules.md`](docs/product/modules.md). A `module:*` label on an
issue does not mean the module exists: only the V1 modules listed there are
built.

## Decisions

Issues are for work that can be done; a question that still needs discussion is
a GitHub Discussion. When a decision changes the architecture, a boundary or a
gate, record it as an ADR (copy the shape of the existing ones) so the reasoning
does not live only in a conversation.
