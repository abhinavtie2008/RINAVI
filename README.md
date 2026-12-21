# RINAVI

[![CI](https://github.com/abhinavtie2008/RINAVI/actions/workflows/ci.yml/badge.svg)](https://github.com/abhinavtie2008/RINAVI/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](https://opensource.org/licenses/Apache-2.0)
[![Ask DeepWiki](https://deepwiki.com/badge.svg)](https://deepwiki.com/abhinavtie2008/RINAVI)

Not another government portal. Your companion across all of them.

**RINAVI is independent and not affiliated with, endorsed by, or acting for any government body, department, or authority.**

RINAVI is an independent, privacy-first companion that helps citizens prepare
and manage applications across Indian government services. The citizen stays
in control: RINAVI assists, explains, and organizes — it never submits
applications, stores portal passwords, or bypasses OTP/CAPTCHA on anyone's
behalf.

## What works today

- **Sign-in & passkeys** — dev sign-in for local work, WebAuthn passkeys, session cookies
- **Consent, deny-by-default** — every feature asks for purpose-scoped consent before touching data
- **Document vault** — upload PDF/TXT (images are accepted but wait for OCR), stateful processing (`processed`, `needs_attention`), retry, delete
- **Extraction** — deterministic field extraction with confidence scores and `line N` locators so you can check where every value came from (OCR/LLM upgrades are planned, not assumed)
- **Profile review** — promote values from a document, review, correct, confirm — values always carry their source, and deleting the source marks them stale
- **Service catalog** — a versioned Delhi e-District income-certificate pack with official sources, guidance, evidence checklist, and form template
- **Application drafts** — confirmed profile values seed source-linked drafts; deterministic preflight leaves missing evidence unresolved, and export is a copy-ready Assist packet, never a submission
- **Application locker** — freeze a completed packet, track its journey with your own notes and reference numbers, and re-apply with your previous evidence
- **Erasure that always works** — deleting a document or your account works even after consent is withdrawn, and purges stored files
- **Redacted audit trail** — account activity is logged, but document contents and PII never reach the audit log
- **One-command local demo** — `docker compose up` in `infra/compose` runs the full stack on PostgreSQL; a smoke script walks the whole citizen flow against it

Data in development is synthetic only. Real documents are out of scope until
the legal/privacy review and security gate pass — that is a deliberate
policy, not a missing feature.

## Status and scope

V1 is **assist-only** and **synthetic-data only**: the build for the first service
(the Delhi e-District income certificate) is code-complete, and the work now is
hardening and the gates before any controlled pilot. RINAVI does not submit
applications, log in to government portals, or handle portal passwords, OTPs or
CAPTCHAs. Anything beyond that, including every future product track, is planned
and not built.

- [Feature status](docs/product/feature-status.md): what is built, partial, planned and deferred
- [Module registry](docs/product/modules.md): the V1 modules and the planned tracks
- [Build masterplan](docs/planning/build-masterplan.md) and [V1 execution plan](docs/planning/v1-execution-plan.md): what comes next and why
- [Architecture decisions](docs/architecture/decisions/), [compliance](docs/compliance/) and [evaluation evidence](docs/evaluation/)
- [Contributing](CONTRIBUTING.md), [definition of done](docs/development/definition-of-done.md), [changelog](CHANGELOG.md) and [security policy](SECURITY.md)

## Layout

- `apps/web` — Next.js web app (TypeScript); responsive and tested on a slow connection, but not yet an installable PWA (no web manifest or service worker, so it needs a connection to load)
- `backend` — FastAPI modular monolith (Python)
- `catalog` — versioned, source-linked service definitions and form templates
- `infra/compose/compose.pilot.yaml` — the pilot host's production-posture stack (fixed settings, required secrets, loopback-only ports); see the pilot runbook §2. Nothing starts it: `scripts/check_pilot_compose.py` fails if CI or the demo compose refers to it, and `scripts/pilot_closed_shape.py` probes a running stack
- `infra/compose/compose.local-https.yaml` + `infra/proxy/Caddyfile.local` — local-only HTTPS for one operator machine: a loopback-only Caddy on `127.0.0.1:8443` with its own local CA, in front of the pilot stack, nothing internet-reachable; see `infra/proxy/README.md`. Nothing starts it: `scripts/check_local_https.py` (run in CI) fails if it publishes anything else, drifts from the production posture, or if CI or the demo compose refers to it
- `infra/compose` — one-command local demo (PostgreSQL, backend, web) with a Redis service for the shared rate-limit store (opt-in: export `RINAVI_RATE_LIMIT_STORAGE_URI=redis://redis:6379/0` before `up`; the default is per-process `memory://`) (object storage is not wired yet)
- `docs` — architecture decision records, compliance, evaluation, handbook, and a static demo of the web UI (see `docs/README.md`)
- `scripts` — bootstrap, dev, and check commands

## Quick start

Requirements: Python 3.14, Node.js 24, and Docker for the PostgreSQL half of
the check (without a daemon, that section is skipped with a message).

```bash
scripts/bootstrap.sh   # create venv, install Python and Node dependencies
scripts/check.sh       # the steps of CI's backend, backend-postgres and web jobs
scripts/dev.sh         # run backend on :8000 and web on :3000
```

On Windows, `bootstrap.sh` and `dev.sh` run under Git Bash, and the gate has a
native entry point:

```powershell
.\scripts\check.ps1
```

Local development uses SQLite; see
`docs/architecture/decisions/0002-sqlite-dev-postgres-prod.md`.
`scripts/dev.sh` enables the dev sign-in route via
`RINAVI_DEV_SIGNIN_ENABLED=true`; without it (or the equivalent line in
`backend/.env`) `/api/v1/auth/dev-signin` returns 404, since dev sign-in is a
sign-in bypass and must be opted into explicitly.

## Local demo (Docker)

Requirements: Docker Desktop (or another Docker engine with Compose v2).

```bash
# from the repository root, after scripts/bootstrap.sh
cd infra/compose
docker compose up --build -d       # first build takes a few minutes
docker compose ps                  # wait until every service shows "healthy"
source ../../scripts/venv.sh && activate_backend_venv ../../backend/.venv
python ../../scripts/smoke_demo.py # walk the whole citizen flow, step by step
docker compose down -v             # stop and erase all demo data
```

The web app is at http://localhost:3000 and the API docs at
http://localhost:8000/docs. Every port binds to loopback only.

This stack is a demo, not the pilot:

- **Synthetic data only.** The smoke script generates its documents in
  memory; do not upload real citizen documents to a local demo.
- **Dev sign-in is a bypass.** The compose file sets
  `RINAVI_DEV_SIGNIN_ENABLED=true` so the demo works without passkeys;
  the hosted pilot must never set it.
- **Images wait for OCR.** PNG/JPEG uploads are accepted but parked as
  `needs_attention` until OCR is implemented.
- The `rinavi_test` database (for running the backend suite against this
  Postgres) is created automatically on a fresh volume; on an existing
  one, run
  `docker compose exec postgres createdb -U rinavi rinavi_test` once.

## Quality gate

`scripts/check.sh` — `scripts/check.ps1` on Windows — runs the steps of CI's
`backend`, `backend-postgres` and `web` jobs in the same order: the two
dependency audits (`pip-audit`, `npm audit`), `ruff`, `pyright`, the suite on
SQLite and again against a throwaway PostgreSQL with `alembic upgrade head` and
`alembic check`, then `eslint`, `tsc`, `vitest` and the production build. Both
entry points call `scripts/check.py`, so the shells and CI cannot drift apart
silently.

It deliberately does not run CI's `docker` and `e2e` jobs: those need image
builds, a compose stack and minutes rather than seconds. A green local run is
evidence about those three jobs and nothing else — the PR is green when the PR
is green.

Without a Docker daemon the PostgreSQL half prints a `SKIP` and the run still
exits 0, but the last line then says what was skipped instead of "All checks
passed". Pass `--require-docker` to make a skip fail the command — the right
choice before a merge you are signing off. Neither check builds the
environment: audit, lint and test what is installed, so a stale venv or
`node_modules` will report drift that is really an old install.
