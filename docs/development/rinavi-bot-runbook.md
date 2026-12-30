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
`3` the report failed its own validation, `4` the Codacy result is uncertain.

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
PR. Unknown keys and bad values reject the whole file. `ai`, `write_commands`
and `remediation` accept only `false` until they are built. `codacy.enabled`
allows live, read-only Codacy requests and is `false`.

## Codacy dry run

There is no mode without `--dry-run`, and no import.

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
so it publishes counts only and uploads no report; run locally to see items.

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

## If it refuses to run

`config rejected:` lists what is wrong. Fix the file; do not work around the
loader.

## Turn it off

There is no server, schedule or App installation. Set `codacy.enabled: false`
and delete the `CODACY_API_TOKEN` secret to stop live reads. To remove the CI
job or workflow, revert the change that added it.
