# RINAVI Bot architecture

Status: **foundation, Codacy dry run, owner-gated issue sync, read-only PR
and CI analysis and security and docs reports** (phases 0.1 to 0.4). Codacy reads and issue writes are
switched off, no GitHub App is registered and the Bot has written nothing to
issues or pull requests. It never writes to Codacy. Everything marked *planned*
below does not exist.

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
| `github` | Read-only repository reader, the gated issue writer and a mock |
| `intel` | PR summary, dependencies, CI diagnosis and the file graph |
| `signals` | Security alert view, Dependabot PR report and documentation audits |
| `findings` | CI states, priority, fingerprint, report and fixture |
| `evidence` | Links pinned to a full commit SHA |
| `audit` | Redaction and the audit logger |
| `commands` | Command parsing and authorisation |
| `ai` | A reasoning interface and a mock; off |
| `remediation` | Protected paths, the fix category registry, patch checks and the gated draft-PR flow |
| `codacy` | Read-only Codacy client, finding source and dry-run report |
| `sync` | Gate, plan and apply for Codacy issues |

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

## Issue sync

`codacy-sync --apply` is the only path that writes, and it writes issues,
labels and comments only. It runs in the **RINAVI Bot Codacy issue sync**
workflow. All of these are checked before the first write:

- `sync.enabled` and `codacy.enabled` are true;
- a manual run on `main` of this repository, started (and re-run) by a login in
  `sync.owners`;
- the named report comes from a successful, manual dry run on `main`, at the
  current commit, no older than `sync.max_report_age_hours`, made by the same
  code and config;
- a fresh complete scan reproduces the report's findings exactly;
- a sync larger than `sync.large_import_threshold` is confirmed by count.

The dry run retains only a manifest of hashes and counts, because workflow
artifacts of a public repository are not private.

| Rule | Behaviour |
| --- | --- |
| One finding, one issue | No grouping. The issue carries `<!-- rinavi-bot:finding=<fingerprint> -->` |
| Trust | Only issues authored by the App's bot login count; anyone can type a marker |
| Duplicates | The list is read again before each create; the workflow allows one sync at a time |
| Updates | Only when rule, severity, location or title changes. Text outside the Bot's block and other labels stay |
| Labels | `rinavi-bot`, `source:codacy`, `severity:*`, `bot-status:open` or `bot-status:resolved` |
| Security | Only known non-security categories are published unless `publish_security_findings` is true |
| Absent findings | Commented and labelled resolved (or closed, by config), only after a complete scan with a confirmed total |
| Never resolved | Issues with a compliance, legal or governance label, or located in such files; issues a person closed stay closed |
| Batches | At most `sync.batch_size` changes per run |
| Failures | A rate limit is waited out. A write of unknown outcome stops the run and is not repeated. A refused write is skipped; five stop the run |

Codacy provides no first-seen date, last-seen date or per-issue link, and the
issue says so. No owner is ever assigned.

**Limits:** each issue is read again just before it is changed, but an edit made
in the instant between that read and the write can still be overwritten. Items
beyond the newest 100 issues are not rechecked before a create, so the single
concurrency group is what prevents duplicates between workflow runs.

## PR and CI analysis

Every command here only reads. Requests are `GET`, plus one fixed GraphQL query
for whether review threads are resolved. A report goes to standard output, to
`report.md` and `report.json`, and in Actions to the job summary and an
artifact. No comment is posted.

| Command | Reports |
| --- | --- |
| `pr-summary <n>` | Purpose as the author states it, commits, changed files and modules, related tests and docs, breaking-change indicators, unresolved threads, reviews, checks |
| `pr-dependencies <n>` | The open PR this one is stacked on, PRs based on it, and how far it is behind its base |
| `ci-diagnose <n or run id>` | Runs, jobs, failed steps and a likely cause |
| `graph <sha>` | The file graph at one commit |

Rules the reports follow:

- Every fact has a GitHub link. A read that fails makes its section `unknown`;
  a list over 100 entries says how many are not shown.
- Text from GitHub is redacted and shown inside a code span, so it cannot add
  links, mentions or HTML.
- A check that is skipped, missing or unfinished is never `success`. "Required"
  is read from branch rulesets; classic branch protection is not read.
- A stack is claimed when another open PR of this repository owns the base
  branch. Long-lived bases (`main`, `develop`, `staging`, `release/*` and
  similar) are excluded. It is still "likely": a branch name is the only
  evidence. The Bot never retargets.
- A cause is `test`, `application`, `runner` or `environment` only when the log
  lines of a failed step show that one kind. Otherwise it is `inconclusive`:
  two kinds, none, no failed step or no log. It is a pattern match, not a proof.
- Nothing is re-run and no setting is changed.

**The graph** holds files and modules, with `contains`, `imports`, `tests` and
`documents` relations. Each comes from a static TypeScript, JavaScript or Python
import, or a Markdown link, with the commit and line it was read from. Calls,
symbols, aliases such as `@/…` and dynamic imports are not derived, so a missing
relation is not proof of independence. Only files whose bytes match the commit
are read. It is built on demand; there is no database.

**Reasoning** (`ai/reasoning.ts`) can explain a finished report. There is no
real provider and `ai.enabled: true` is rejected, so it is off. The interface
gives a provider redacted fact text without links, and drops the whole answer
unless every claim cites known facts and names no number, path, link or outcome
that those facts do not. That check cannot judge meaning; an explanation would
never replace the facts.

**Workflows.** *RINAVI Bot PR intelligence* runs on pull requests with the
base commit's code, no secrets and a read-only token. *RINAVI Bot CI diagnosis*
runs after a `CI` run that did not succeed, from the default branch, so it
starts only once it is on `main`.

## Security, dependency and documentation reports

The Bot is an **aggregator, not a scanner**. It adds no scan and replaces none;
it changes no alert, dependency setting or security control.

| Tool on `main` | State when written | What the Bot reads |
| --- | --- | --- |
| CodeQL | Runs as GitHub checks, with no workflow file here | Code scanning alerts and analyses |
| Dependabot version updates | `.github/dependabot.yml` | Its pull requests |
| Dependabot alerts | Not verified | Open alerts |
| Codacy | Runs as a GitHub check | Issues, only if `codacy.enabled` and a token are set |
| Dependency review, `pip-audit`, `npm audit` | CI steps | Only their check results, in a PR's checks |
| Scorecard | Not configured (a workflow is proposed in PR #294) | Code scanning, once it uploads there |
| zizmor | Not configured | Code scanning, once it uploads there |
| Secret scanning | Not verified | Nothing, on purpose |

The alert reads follow GitHub's documented response shapes and are tested with
fixtures only; they have **not been run against this repository**.

**`security-report`** groups alerts as critical, high, medium, low or unknown.
Each keeps its source severity and state, an ID such as `codeql:12`, its age and
its links. The grouping is for reading only: a code scanning rule with no
security severity sorts `error` as high, `warning` as medium and `note` as low.
Each scanner is listed as reported, partial, stale, not run, not configured, not
read or unknown. While any is not reported, an empty group says **unknown**, and
no report calls the repository secure or clean.

**`dependency-report <pr>`** reads a Dependabot PR: ecosystem, group, packages
with current and target versions, open alerts for those packages (matched by
name, not version), advisory IDs its text mentions, and checks.

**`docs-audit`** reports broken links (from `scripts/check_doc_links.py`),
commit and branch references that no longer resolve, named paths that are
missing, ADR number clashes, and for `--pr` a code change with no changelog or
test file. Every finding is for a person to judge.

**Compliance checks only flag.** They compare a few retention periods across
`docs/compliance` and `docs/operations`, and unticked checklist items against
"item N is signed off". They cite both lines and recommend owner review. They do
not read legal meaning, and finding nothing is not proof of agreement. The Bot
edits no document and changes no gate, and refuses to write a report anywhere in
the repository except `apps/bot/bot-report/`.

These commands run locally. No workflow publishes their alert data: the alert reads
would need new permissions, and this repository is public.

## GitHub App permission plan

Nothing is granted yet. Each stage needs the owner's decision and its own
reviewed change.

| Stage | Repository permissions | Allows |
| --- | --- | --- |
| Now | none | Offline fixtures |
| Issue sync (0.2B) | Issues: read and write; Metadata: read | The issue-sync job only |
| Analysis with the App (planned) | adds Contents, Pull requests, Checks, Commit statuses, Actions: read | Reading. Today's workflows use the workflow token with these reads |
| Draft-PR fixes (1.0) | adds Contents and Pull requests: write | The remediation job only, after authorisation |

**Neither write permission is granted yet**, and `remediation.enabled` is
`false`. The sync
job's token is created at run time, limited to this repository, asks for
Issues: write alone and is revoked when the job ends. The workflow's own token
only reads. No personal access token is accepted.

Never requested: Administration, Secrets, Workflows, Environments, Deployments
or organisation permissions. The App is installed on this repository only and
is never added to a ruleset bypass list. A write permission for Contents or Pull
requests can technically merge; the branch ruleset and the Bot having no merge
operation are what prevent it. Check both before granting the App either one.

## Command authorisation

Commands are `help`, `status`, `next-task`, `explain <number or path>`,
`issue-triage`, `security-report`, `codacy-sync --dry-run`, `docs-audit`,
`weekly-report`, `pr-summary <number>`, `pr-dependencies <number>` and
`ci-diagnose <number or run id>` and `fix <issue number>`, each written `/rinavi …` alone on the first
line of a comment. The grammar is closed: anything else is refused without being
repeated back, and comment text is never run or passed to a model.

Parsing grants nothing. The actor must be listed in `allowed_users` (logins
compare case-insensitively), `commands.read_access` must be `allowlist`, and an
invalid config denies everyone. The list is empty, so every command is denied.
For these commands the Bot asks GitHub nothing about who the actor is. Bots, the Bot itself and
comments carrying its marker are ignored. No comment command writes anything:
`/rinavi fix` only shows a plan. The write paths are the owner-gated Codacy sync
and the remediation workflow, and no comment can start either.

`rinavi-bot-commands.yml` runs the default branch's code with read permissions
only. The answer goes to the job summary; **no comment is posted**. An answered
command leaves an artifact named after the comment, so a redelivery is not
answered twice; a refusal leaves none. Anyone can still start a run by writing a
`/rinavi` comment. The summary is public, so there `security-report` and the
Codacy dry run are not run.

## Team reports

`rinavi-bot-reports.yml` builds a daily and a weekly report. A report covers the
whole UTC days before the day it runs (one or seven) on `main`, and each count
links to the GitHub page to check it on. Open pull requests, blocked work and
upcoming tasks are as of the run. A read that fails is **unknown** and a cut
list says so; neither is shown as zero. CI counts include only this
repository's `push`, schedule, manual and CodeQL runs on `main`, not comment or
pull request runs or the Bot's own. A report is skipped if its window already
has an artifact from `main`. Public reports leave security alerts out.

`next-task` orders open issues and pull requests by priority label, then by how
much they unblock, then by age, and leaves out drafts and blocked work
(`Blocked by #n`, `Depends on #n`, a `blocked` label, or a branch stacked on
another pull request). Owners come from CODEOWNERS and `team.areas`. It is a
suggestion: nothing is assigned, moved or closed.

GitHub Projects is not integrated. It would need a further permission, so it is
left as a possible later extension.

## State model

The Bot keeps no database. State is in the issues it maintains and is read on
each run; a finding's
identity is a fingerprint of its source, rule, path and anchor, which does not
change with the commit or line number.

A CI check is one of `success`, `failure`, `cancelled`, `skipped`, `blocked`,
`not_run`, `queued`, `in_progress` or `unknown`. Only a completed run that reports success is
`success`. A required check that is absent is `not_run`. An empty required list
does not pass. GitHub's `neutral` is reported as `unknown`.

Priority: critical `P0`, high `P1`, medium `P2`, low and info `P3`, unknown `P1`.

## Draft-PR remediation

Off by default. The registry in `apps/bot/src/remediation/policy.ts` holds one
category, approved by the owner: `docs-broken-links`. It repairs a relative
Markdown link only when exactly one file of the same name exists, uses no AI, and
changes at most 3 files and 20 lines in `README.md` or `docs/`, outside
compliance, operations, decision records, planning, evaluation and discovery.
Adding a category needs code, review and a config change.

1. `/rinavi fix <issue>` shows the category, finding, paths, evidence, required
   checks and a plan ID. Nothing is written.
2. An owner runs the `rinavi-bot-remediation` workflow from `main` with that ID.
   It refuses an unlisted or bot actor, a re-run, a changed issue, file, policy
   or `main` commit, and a second open PR for the same finding unless
   overridden.
3. The repository link check runs on a patched copy.
4. Only then is a token minted, for this repository, with Contents and Pull
   requests write. The Bot creates one `rinavi-bot/fix-…` branch and a **draft**
   PR. It cannot mark it ready, review, merge, deploy or close the issue.

Protected paths are checked in code before a plan and again before a write.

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
