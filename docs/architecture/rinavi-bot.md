# RINAVI Bot architecture

Status: **foundation and Codacy dry run** (phases 0.1 and 0.2). The Bot reads
fixtures and, only if switched on, Codacy. It has no live GitHub access, no
GitHub App registration and writes nothing to GitHub or Codacy. Everything
marked *planned* below does not exist.

The Bot is a maintenance tool for this repository. It is not part of the product
that citizens use.

## Chosen shape

- A separate package, [`apps/bot`](../../apps/bot), on Node 24 and TypeScript,
  with its own lockfile. It adds nothing to `backend/`: no route, table or
  dependency.
- *Planned:* GitHub Actions is the execution host and a dedicated GitHub App is
  the identity. There is no always-on server, webhook listener or database.
- One runtime dependency, `yaml`. Tests use Node's built-in runner.

| Folder in `apps/bot/src` | Holds |
| --- | --- |
| `domain` | Provider-neutral models |
| `config` | The strict config loader |
| `github` | Read-only adapter interface and its mock |
| `findings` | CI states, priority, fingerprint, report and fixture |
| `evidence` | Links pinned to a full commit SHA |
| `audit` | Redaction and the audit logger |
| `commands` | Command parsing and authorisation |
| `ai` | An interface and a disabled implementation |
| `remediation` | Protected paths; every proposal is refused |
| `codacy` | Read-only Codacy client, finding source and dry-run report |

## Threat boundaries

- **All repository and external text is untrusted**: issue and PR text,
  comments, commit messages, file contents and check names. It is data. It never
  changes the Bot's policy or permissions.
- **Configuration comes from a reviewed branch.** *Planned:* a live run reads
  `.github/rinavi-bot.yml` from the default branch, never from a PR head, so a
  PR cannot grant itself access.
- **No secrets in output.** The audit logger keeps flat scalar values and
  redacts token shapes, private keys, secret environment values, sensitive
  field names and Aadhaar-shaped numbers. Pattern matching cannot catch every
  secret, so raw payloads and credentials must never be passed to it.
- **Synthetic data only, assist-only.** The Bot touches no citizen data and no
  government portal.

## Codacy source

Contract checked on 2026-12-30 against
[Codacy's API guide](https://docs.codacy.com/codacy-api/using-the-codacy-api/),
its [OpenAPI definition](https://api.codacy.com/api/api-docs/swagger.yaml) and
the client code Codacy publishes as `@codacy/codacy-cloud-cli` 1.19.1. No real
request has been made yet, so none of it is confirmed against the live service.

| Topic | What the Bot relies on |
| --- | --- |
| Requests | `GET` repository with analysis (`?branch=`), `POST issues/search`, `POST ignoredIssues/search`, all under `https://api.codacy.com/api/v3/analysis/organizations/gh/abhinavtie2008/repositories/RINAVI` |
| Authentication | `api-token` header. The token stays in `CODACY_API_TOKEN` |
| Pagination | `limit=100`; follow `pagination.cursor` until it is absent |
| Rate limit | Documented as 2500 requests per 5 minutes, answered with 503 or 504; 429 is retried too. Four attempts, waits capped at 60 seconds |
| Identity | `resultDataId`, described as the stable ID. Without it: tool, rule, path and line. Never title or message |
| Severity | `Error` critical, `High` high, `Warning` medium, `Info` low. Anything else is unsupported |
| Status | Issues have no status field. "Open" means returned by the search and not in the ignored list |
| Dates | No first-seen or last-seen exists; both are `null`. `commitInfo` is the introducing commit |
| Links | No per-issue URL is provided; the report links the file and line at the analysed commit |

Pull-request issues come from separate endpoints that the Bot never calls.

### When a result is complete

All of these must hold, before and after the pages are read: the branch is
Codacy's default branch, its last analysed commit is the head of `main`, the
analysis has ended and none has started since, and nothing changed meanwhile.
The pages must end normally, match the reported total, contain only supported
records and agree on each ID. Otherwise the result is `uncertain`, with reasons.

**Limit:** an ended analysis is the only marker found. It does not say that
every tool succeeded. Before relying on a `complete` result, the owner should
read the commit's analysis in Codacy.

## GitHub App permission plan

Nothing is granted yet. Each stage needs the owner's decision and its own
reviewed change.

| Stage | Repository permissions | Allows |
| --- | --- | --- |
| 0 (now) | none | Offline fixtures |
| 1 | Metadata, Contents, Pull requests, Checks, Commit statuses: read | Status reports |
| 2 | adds Issues and Pull requests: write | Issues and comments |
| 3 | adds Contents: write | Proposed fixes on a branch, as a draft PR |

Never requested: Administration, Secrets, Workflows, Environments, Deployments
or organisation permissions. The App is installed on this repository only and
is never added to a ruleset bypass list. A write permission for Contents or Pull
requests can technically merge; the branch ruleset and the Bot having no merge
operation are what prevent it, so stage 3 needs that checked before it starts.

## Command authorisation

A command is `/rinavi status` or `/rinavi help`, alone on the first line of a
comment. Parsing grants nothing. The actor must be listed in `allowed_users`
(logins compare case-insensitively), and an invalid config denies everyone. The
list is empty, so every command is denied. There are no write commands. Nothing
reads comments yet.

## State model

The Bot stores nothing. State is derived from GitHub on each run; a finding's
identity is a fingerprint of its source, rule, path and anchor, which does not
change with the commit or line number.

A CI check is one of `success`, `failure`, `cancelled`, `skipped`, `blocked`,
`not_run`, `pending` or `unknown`. Only a completed run that reports success is
`success`. A required check that is absent is `not_run`. An empty required list
does not pass. GitHub's `neutral` is reported as `unknown`.

Priority: critical `P0`, high `P1`, medium `P2`, low and info `P3`, unknown `P1`.

## Prohibited actions

The Bot must never:

- merge, auto-merge, approve a PR or mark one ready;
- deploy, publish a release, or change secrets, branch protection, App
  permissions or security settings;
- change legal or compliance decisions, pilot gates, participant scope, consent
  or retention policy, or legal-review material (it may flag a contradiction);
- submit to or log in to a government portal, handle a credential, OTP or
  CAPTCHA, or handle real citizen documents or participant data.

Protected paths are listed in `apps/bot/src/config/config.ts`. The repository
config can add to that list but cannot remove from it.
