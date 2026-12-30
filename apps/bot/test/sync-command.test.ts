import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runCli } from "../src/run.ts";
import { HEAD, page, scan } from "./fixtures/codacy.ts";
import { BOT, memorySink, NOW, REPOSITORY, style } from "./fixtures/sync.ts";

const temp = () => mkdtempSync(join(tmpdir(), "sync-"));
const committed = fileURLToPath(new URL("../../../.github/rinavi-bot.yml", import.meta.url));
const ON = `version: 1
codacy: {enabled: true}
sync:
  enabled: true
  bot_login: '${BOT}'
  owners: [owner-one]
`;
const configFile = (text = ON) => {
  const path = join(temp(), "bot.yml");
  writeFileSync(path, text);
  return path;
};
const codacy = (records: () => unknown[], scanBody: () => unknown = () => scan()) => async (url: string) => {
  const found = records();
  const body = url.includes("ignoredIssues")
    ? page([])
    : url.includes("issues/search")
      ? page(found, undefined, found.length)
      : scanBody();
  return new Response(JSON.stringify(body), { status: 200 });
};
const env = {
  GITHUB_ACTIONS: "true",
  GITHUB_EVENT_NAME: "workflow_dispatch",
  GITHUB_REF: "refs/heads/main",
  GITHUB_REPOSITORY: REPOSITORY,
  GITHUB_SHA: HEAD,
  GITHUB_RUN_ID: "777",
  GITHUB_ACTOR: "owner-one",
  GITHUB_TRIGGERING_ACTOR: "owner-one",
  CODACY_API_TOKEN: "fixture-token-value",
  GITHUB_TOKEN: "ghs_readfixture",
  RINAVI_BOT_APP_TOKEN: "ghs_writefixture",
  RINAVI_BOT_LOGIN: BOT,
};
const goodRun = {
  path: ".github/workflows/rinavi-bot-codacy-dry-run.yml",
  event: "workflow_dispatch",
  status: "completed",
  conclusion: "success",
  headBranch: "main",
  headSha: HEAD,
  repository: REPOSITORY,
  headRepository: REPOSITORY,
  createdAt: "2026-03-01T11:00:00Z",
};

async function setup(records: unknown[] = [style(1), style(2)], config = configFile()) {
  const out = temp();
  const mock = memorySink();
  let current = records;
  const deps = {
    fetchImpl: codacy(() => current),
    issueSink: () => mock.sink,
    runReader: () => ({ getRun: async () => goodRun }),
    now: () => NOW,
    sleep: async () => {},
  };
  const dry = await runCli(["codacy-sync", "--dry-run", "--head-sha", HEAD, "--out", out], config, { ...deps, env });
  assert.equal(dry.code, 0, dry.stderr);
  const manifest = join(out, "manifest.json");
  const reportId = JSON.parse(readFileSync(manifest, "utf8")).reportId as string;
  const apply = (over: { env?: Record<string, string>; args?: string[]; id?: string; deps?: object; config?: string } = {}) =>
    runCli(
      ["codacy-sync", "--apply", "--report-id", over.id ?? reportId, "--manifest", manifest, ...(over.args ?? [])],
      over.config ?? config,
      { ...deps, ...over.deps, env: { ...env, ...over.env } },
    );
  return { out, mock, dry, manifest, reportId, apply, change: (next: unknown[]) => (current = next) };
}

test("the dry run retains a manifest with no finding details, and writes nothing", async () => {
  const { manifest, mock, out, reportId, dry } = await setup();
  const text = readFileSync(manifest, "utf8");
  assert.match(reportId, /^777-[0-9a-f]{12}$/);
  assert.ok(!text.includes("src/file") && !text.includes("Rule S") && !text.includes("ghs_"));
  assert.equal(mock.writes.length, 0);
  assert.match(dry.stdout, /Would create \| 2/);
  assert.ok(dry.stdout.includes(reportId));
  assert.equal(JSON.parse(readFileSync(join(out, "reconciliation.json"), "utf8")).create, 2);
});

test("an approved report is applied once", async () => {
  const { apply, mock } = await setup();
  const first = await apply();
  assert.equal(first.code, 0, first.stderr + first.stdout);
  assert.equal(mock.issues.length, 2);
  assert.equal((await apply()).code, 0);
  assert.equal(mock.issues.length, 2);
  assert.ok(!(first.stdout + first.stderr).includes("ghs_"));
});

test("apply is refused when any precondition fails, with no writes", async () => {
  const { apply, mock, manifest, reportId } = await setup();
  const run = (over: object) => ({ deps: { runReader: () => ({ getRun: async () => ({ ...goodRun, ...over }) }) } });
  const cases: Array<[string, Parameters<typeof apply>[0], RegExp]> = [
    ["disabled", { config: committed }, /enabled/],
    ["not in Actions", { env: { GITHUB_ACTIONS: "" } }, /Actions/],
    ["other event", { env: { GITHUB_EVENT_NAME: "push" } }, /workflow_dispatch/],
    ["wrong branch", { env: { GITHUB_REF: "refs/heads/dev" } }, /main/],
    ["other repo", { env: { GITHUB_REPOSITORY: "x/y" } }, /repository/],
    ["actor", { env: { GITHUB_ACTOR: "stranger" } }, /owner/],
    ["re-runner", { env: { GITHUB_TRIGGERING_ACTOR: "stranger" } }, /owner/],
    ["personal token", { env: { RINAVI_BOT_APP_TOKEN: "ghp_personal" } }, /installation token/],
    ["other bot", { env: { RINAVI_BOT_LOGIN: "other[bot]" } }, /bot_login/],
    ["bad id", { id: "latest" }, /report ID/i],
    ["unknown id", { id: "778-" + reportId.split("-")[1] }, /report ID/i],
    ["failed run", run({ conclusion: "failure" }), /successful/],
    ["other workflow", run({ path: ".github/workflows/ci.yml" }), /dry-run workflow/],
    ["branch run", run({ headBranch: "dev" }), /main/],
    ["fork run", run({ headRepository: "fork/RINAVI" }), /repository/],
    ["stale", run({ createdAt: "2026-02-27T00:00:00Z" }), /old/],
    ["moved main", { env: { GITHUB_SHA: "c".repeat(40) } }, /commit/],
    ["config changed", { config: configFile(`${ON}  batch_size: 3\n`) }, /configuration/],
  ];
  for (const [name, over, expected] of cases) {
    const result = await apply(over);
    assert.equal(result.code, 2, name);
    assert.match(result.stderr, expected, name);
  }
  const original = readFileSync(manifest, "utf8");
  for (const [key, value, expected] of [
    ["implementationHash", "0".repeat(64), /implementation/],
    ["completeness", "uncertain", /complete/],
    ["branch", "dev", /branch/],
  ] as const) {
    writeFileSync(manifest, JSON.stringify({ ...JSON.parse(original), [key]: value }));
    assert.match((await apply()).stderr, expected, key);
  }
  assert.equal(mock.writes.length, 0);
});

test("apply is refused if the findings changed or the scan is partial", async () => {
  const { apply, change, mock } = await setup();
  change([style(1)]);
  const changed = await apply();
  assert.equal(changed.code, 2);
  assert.match(changed.stderr, /differ/);
  change([style(1), style(2)]);
  const partial = await apply({ deps: { fetchImpl: codacy(() => [style(1)], () => ({ data: {} })) } });
  assert.equal(partial.code, 4);
  assert.equal(mock.writes.length, 0);
});

test("a large import needs a second confirmation naming the count", async () => {
  const records = [1, 2, 3].map((n) => style(n));
  const { apply, mock, dry } = await setup(records, configFile(`${ON}  large_import_threshold: 2\n`));
  assert.match(dry.stdout, /confirm_large_import.*3/);
  assert.match((await apply()).stderr, /confirm/);
  assert.equal((await apply({ args: ["--confirm-large-import", "2"] })).code, 2);
  assert.equal(mock.writes.length, 0);
  assert.equal((await apply({ args: ["--confirm-large-import", "3"] })).code, 0);
  assert.equal(mock.issues.length, 3);
});

test("the dry run warns when resolutions alone make the sync large", async () => {
  const config = configFile(`${ON}  large_import_threshold: 1\n`);
  const first = await setup([style(1), style(2)], config);
  assert.equal((await first.apply({ args: ["--confirm-large-import", "2"] })).code, 0);
  first.change([]);
  const out = temp();
  const dry = await runCli(["codacy-sync", "--dry-run", "--head-sha", HEAD, "--out", out], config, {
    env,
    fetchImpl: codacy(() => []),
    issueSink: () => first.mock.sink,
  });
  assert.match(dry.stdout, /confirm_large_import = 0/);
});
