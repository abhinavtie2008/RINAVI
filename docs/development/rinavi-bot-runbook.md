# RINAVI Bot runbook

Design and boundaries: [RINAVI Bot architecture](../architecture/rinavi-bot.md).

## Run it

Needs Node 24. No token, secret or network access is used after installing.

```bash
npm --prefix apps/bot ci
npm --prefix apps/bot run bot -- status --fixture
```

The report is JSON on standard output; the audit line goes to standard error.
Add `--silent` after `run` to keep npm's own banner out of the JSON. Everything
in the report is synthetic.

Exit codes: `0` report printed, `1` unknown arguments, `2` config rejected,
`2` also means an apply was refused, `3` the report failed its own validation,
`4` the Codacy result is uncertain, `5` an apply stopped or skipped writes.

## Check it

```bash
cd apps/bot
npm run lint
npm run typecheck
npm test
npm run build
```

CI runs the same steps in the `bot` job, and `scripts/check.sh` includes them.
The `bot` job is not one of the required checks on `main`.

## Change the config

Edit [`.github/rinavi-bot.yml`](../../.github/rinavi-bot.yml) through a reviewed
PR. Unknown keys and bad values reject the whole file. `ai` accepts only `false`
until it is built. `write_commands.enabled` must match `remediation.enabled`,
which is `false`. `codacy.enabled`
allows live, read-only Codacy requests and is `false`; `sync.enabled` allows
issue writes and is `false`.

## Codacy dry run

A dry run changes nothing. Writing needs a separate `--apply`, described below.

Try it offline with synthetic data:

```bash
npm --prefix apps/bot run bot -- codacy-sync --dry-run --fixture
```

It writes `report.json` and `summary.md` to `apps/bot/codacy-report/`, which
git ignores.

### Before a real run

1. In Codacy, create an account API token. It can do whatever your account can,
   including changes, so keep it only where it is used and revoke it if unsure.
2. In GitHub, open **Settings, Secrets and variables, Actions** and add the
   repository secret `CODACY_API_TOKEN`. Never put it in a file or a chat.
3. Set `codacy.enabled: true` through a reviewed PR.

### Run it

From a machine you control, with `CODACY_API_TOKEN` set in the environment:

```bash
git fetch origin
npm --prefix apps/bot run bot -- codacy-sync --dry-run \
  --head-sha "$(git rev-parse origin/main)"
```

Or run the **RINAVI Bot Codacy dry run** workflow from the Actions tab. GitHub
offers it only once the workflow file is on `main`. The repository is public,
so it publishes counts and a Report ID, and retains a manifest without finding
details for 7 days. Run locally to see items.

### Review the result

1. `Result` must be `complete`. If it is `uncertain`, read the reasons and do
   not use the counts.
2. In Codacy, check that every tool succeeded for the analysed commit.
3. Compare `unique` with the issue count Codacy shows for `main`. Explain any
   difference, including duplicates, skipped and unsupported records.
4. Sample the items in `report.json` against Codacy.
5. Treat the report as sensitive: it lists where security findings are. Do not
   attach it to a public issue or PR.

A dry run authorises no import.

## Issue sync

Off until you do all of this. The workflows exist in Actions only once they are
on `main`.

### One-time setup

1. **Environment first.** In **Settings, Environments**, create
   `rinavi-bot-issue-sync`, limit its deployment branches to `main` and add
   yourself as a required reviewer. Do this before adding any key: GitHub
   creates a missing environment with no protection.
2. Register a GitHub App with repository permissions **Issues: read and write**
   and **Metadata: read**, nothing else, no webhook. Install it on this
   repository only.
3. In that environment, add the variable `RINAVI_BOT_CLIENT_ID` and the secret
   `RINAVI_BOT_PRIVATE_KEY`. Do not add the key as a repository secret.
4. Decide about security findings. The repository is public and
   [`SECURITY.md`](../../SECURITY.md) says not to open public issues for them, so
   `publish_security_findings` is `false`. Leave it unless you change that policy.
5. Through a reviewed PR, set `codacy.enabled: true`, and under `sync`:
   `enabled: true`, `bot_login: "<app-slug>[bot]"`, `owners: [<your login>]`.
   For the first import, set `batch_size: 5`.

### Each sync

1. Run **RINAVI Bot Codacy dry run**. Note the Report ID and the
   reconciliation counts.
2. Review the items locally at the same commit. Set `GITHUB_RUN_ID` to the
   number before the dash in the Report ID:

   ```bash
   git switch main && git pull
   GITHUB_RUN_ID=<run id> npm --prefix apps/bot run bot -- codacy-sync --dry-run \
     --head-sha "$(git rev-parse HEAD)"
   ```

   The Report ID it prints must equal the workflow's. If it does not, the
   findings differ: stop and run the dry run again.
3. Run **RINAVI Bot Codacy issue sync** with that `report_id`. For a large sync,
   also give `confirm_large_import` the unique count the dry run shows. Approve
   the environment deployment.
4. Check the issues created. `remaining` above 0 means another batch: run the
   sync again with the same ID while the report is under 24 hours old and `main`
   has not moved.
5. After the first batch looks right, raise `batch_size` if wanted. Any config
   or code change needs a new dry run.

If a run stops with `unknown_outcome`, check the issues, then run it again: it
finds what was already created. `failed` above 0 means GitHub refused some
writes; read the job log before rerunning.

## PR and CI reports

In Actions, open the run of **RINAVI Bot PR intelligence** or **RINAVI Bot CI
diagnosis** and read the job summary; the artifact holds the same report for 7
days. A fork's pull request gets the same read-only run.

Locally, from `apps/bot`, with a read-only token in `GITHUB_TOKEN`:

```sh
npm run bot -- pr-summary 123 --graph-sha "$(git rev-parse HEAD)"
npm run bot -- pr-dependencies 123
npm run bot -- ci-diagnose 123          # or a workflow run id
npm run bot -- graph "$(git rev-parse HEAD)"
```

Reports are written to `bot-report/` (`--out` changes it). Exit codes: 0 done,
1 usage, 2 refused (no token or bad repository name), 5 a needed read failed.
`GITHUB_REPOSITORY` selects another repository. The graph reads the local
checkout and leaves out files that differ from the named commit.

An `unknown` section means the data could not be read, often a missing
permission. Read the linked log before acting on a likely cause.

## Security, dependency and docs reports

From the repository root, with Node 24:

```sh
python3 scripts/check_doc_links.py > /tmp/links.txt
npm --prefix apps/bot run bot -- docs-audit --link-report /tmp/links.txt
npm --prefix apps/bot run bot -- dependency-report 284
npm --prefix apps/bot run bot -- security-report
```

`docs-audit` works offline; commit and branch references then show as unknown.
The other two need `GITHUB_TOKEN` with read access. `security-report` also needs
read access to code scanning and Dependabot alerts.

**The security report can hold unfixed vulnerabilities.** This repository is
public and `SECURITY.md` asks for them not to be disclosed publicly, so do not
paste the report into an issue, PR or public log.

## Team commands and reports

Nobody can use the comment commands until their login is in `allowed_users` in
`.github/rinavi-bot.yml`. Set `commands.read_access: disabled` to switch them
off again. The answer appears in the "RINAVI Bot commands" run summary, not as a
reply. The workflows do nothing until this code is on `main`.

Locally, with `GITHUB_TOKEN` set to read access:

```sh
npm --prefix apps/bot run bot -- ask '/rinavi next-task'
npm --prefix apps/bot run bot -- report weekly
```

A local `report` without `--public`, and `ask '/rinavi security-report'`, read
security alerts: treat the output like the security report above. Behind a proxy,
set `NODE_USE_ENV_PROXY=1`.

## Draft-PR fixes

Nothing here is set up. It needs the `protect-main-review` ruleset active with
the App **not** on its bypass list, because a Contents write token could
otherwise merge.

One-time setup, by the owner, in this order:

1. Create the environment `rinavi-bot-remediation`, limit it to `main` and add a
   required reviewer. Do this before adding the key.
2. Approve Contents and Pull requests: write on the App.
3. In that environment only, add the variable `RINAVI_BOT_CLIENT_ID` and the
   secret `RINAVI_BOT_PRIVATE_KEY`.
4. Create the label `rinavi-fix:doc-links`.
5. In a reviewed PR set `write_commands.enabled` and `remediation.enabled` to
   `true`, `remediation.categories` to `[docs-broken-links]`, and list logins in
   both `remediation.owners` and `allowed_users`. Set `sync.bot_login` to the
   App's login.

To fix one issue: label an open issue that names the Markdown file, comment
`/rinavi fix <number>`, read the plan and each new link target, then run the
workflow from `main` with the issue number and plan ID.

Limits:

- The link check covers the whole repository, so an unrelated broken link on
  `main` blocks the fix. Repair that one by hand first.
- A failure after the branch is created can leave a `rinavi-bot/fix-…` branch
  with no PR. Delete it by hand.
- This workflow has never run. The environment, App token and GitHub re-run
  behaviour are unverified.

## If it refuses to run

`config rejected:` lists what is wrong. Fix the file; do not work around the
loader.

## Turn it off

There is no server. The report workflow runs on a schedule; disable it in the
Actions tab or revert it. To stop writes, set `sync.enabled: false`, or
uninstall the App at once. Set `codacy.enabled: false` and delete the
`CODACY_API_TOKEN` secret to stop live reads. Issues already created stay. To remove the CI
job or workflow, revert the change that added it.
