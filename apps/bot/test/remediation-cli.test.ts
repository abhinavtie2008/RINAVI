import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { applyFix } from "../src/remediation/apply.ts";
import { buildFixPlan } from "../src/remediation/plan.ts";
import { runCli } from "../src/run.ts";
import { ENABLED, fixContext, OTHER, recordingSink } from "./fixtures/fix.ts";
import { REPO, sha } from "./fixtures/intel.ts";

test("a base that moves just before the write stops it", async () => {
  const ctx = fixContext();
  const plan = await buildFixPlan(12, ctx);
  assert.ok(plan.ok);
  let reads = 0;
  const moving = { ...ctx.reader, listBranches: async () => [{ name: "main", sha: (reads += 1) > 1 ? OTHER : sha("a") }] };
  const { sink, drafts } = recordingSink();
  const who = { actor: "octo", triggeringActor: "octo", attempt: "1", checksPassed: ["doc-links"] };
  const request = { issue: 12, planId: plan.id, override: false, ...who };
  const result = await applyFix(request, { ...ctx, reader: moving }, sink);
  assert.match(result.message, /stale/);
  assert.equal(drafts.length, 0);
});

test("the CLI plans into a folder and applies only with an App token on main", async () => {
  const ctx = fixContext();
  mkdirSync(join(ctx.checkout, ".git"));
  writeFileSync(join(ctx.checkout, ".git", "HEAD"), `${sha("a")}\n`);
  const config = join(mkdtempSync(join(tmpdir(), "config-")), "bot.yml");
  writeFileSync(config, `version: 1\n${ENABLED}\n`);
  const { sink, drafts } = recordingSink();
  const env = { GITHUB_TOKEN: "placeholder", GITHUB_REPOSITORY: REPO, GITHUB_ACTOR: "octo" };
  const deps = { env, checkout: ctx.checkout, reader: () => ctx.reader, prSink: () => sink };

  const out = join(mkdtempSync(join(tmpdir(), "out-")), "fix");
  const planned = await runCli(["fix", "12", "--plan", "--out", out], config, deps);
  assert.equal(planned.code, 0, planned.stdout + planned.stderr);
  assert.equal(readFileSync(join(out, "patched", "docs", "guide.md"), "utf8"), "See [setup](development/setup.md#run) first.\n");
  const id = /Plan ID: `([0-9a-f]{16})`/.exec(planned.stdout)![1]!;
  const args = ["fix", "12", "--apply", "--plan-id", id];

  const full = { ...env, GITHUB_REF: "refs/heads/main", RINAVI_BOT_APP_TOKEN: "placeholder", RINAVI_BOT_LOGIN: "rinavi[bot]", GITHUB_TRIGGERING_ACTOR: "octo", GITHUB_RUN_ATTEMPT: "1", RINAVI_CHECKS_PASSED: "doc-links" };
  for (const over of [{ GITHUB_REF: "refs/heads/x" }, { RINAVI_BOT_APP_TOKEN: "" }, { RINAVI_BOT_LOGIN: "other[bot]" }]) {
    assert.equal((await runCli(args, config, { ...deps, env: { ...full, ...over } })).code, 2);
  }
  assert.equal(drafts.length, 0);
  const applied = await runCli(args, config, { ...deps, env: full });
  assert.equal(applied.code, 0, applied.stderr);
  assert.equal(drafts.length, 1);
  assert.equal((await runCli(["fix", "12", "--apply"], config, deps)).code, 1);
});

test("the shipped config leaves remediation off", async () => {
  const path = new URL("../../../.github/rinavi-bot.yml", import.meta.url).pathname;
  const env = { GITHUB_TOKEN: "placeholder", GITHUB_REPOSITORY: REPO };
  const ctx = fixContext();
  const out = mkdtempSync(join(tmpdir(), "off-"));
  const result = await runCli(["fix", "12", "--plan", "--out", out], path, {
    env,
    checkout: ctx.checkout,
    reader: () => ctx.reader,
  });
  assert.equal(result.code, 2);
  assert.match(result.stdout, /disabled/);
});
