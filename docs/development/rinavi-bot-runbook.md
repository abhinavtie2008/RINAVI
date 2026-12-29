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
`3` the report failed its own validation.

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
PR. Unknown keys and bad values reject the whole file. `ai`, `write_commands`,
`codacy` and `remediation` accept only `false` until they are built.

## If it refuses to run

`config rejected:` lists what is wrong. Fix the file; do not work around the
loader.

## Turn it off

There is nothing running to stop: no server, schedule or App installation. To
remove the CI job, revert the change that added it.
