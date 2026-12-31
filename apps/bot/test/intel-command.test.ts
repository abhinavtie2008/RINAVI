import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { handleCommand } from "../src/intel/command.ts";
import { parseCommand } from "../src/commands/commands.ts";
import { parseConfig } from "../src/config/config.ts";
import { runCli } from "../src/run.ts";
import { fakeReader, REPO, world } from "./fixtures/intel.ts";

const committed = fileURLToPath(new URL("../../../.github/rinavi-bot.yml", import.meta.url));
const env = { GITHUB_TOKEN: "ghs_fixture", GITHUB_REPOSITORY: REPO };

test("the CLI writes JSON and Markdown reports", async () => {
  for (const command of ["pr-summary", "pr-dependencies", "ci-diagnose"]) {
    const out = mkdtempSync(join(tmpdir(), "intel-"));
    const result = await runCli([command, "1", "--out", out], committed, { env, reader: () => fakeReader(world()) });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(JSON.parse(readFileSync(join(out, "report.json"), "utf8")).repository, REPO);
    assert.equal(readFileSync(join(out, "report.md"), "utf8"), result.stdout);
  }
});

test("bad arguments, a missing token and a missing PR are refused", async () => {
  const deps = { env, reader: () => fakeReader(world()) };
  assert.equal((await runCli(["pr-summary", "x"], committed, deps)).code, 1);
  assert.equal((await runCli(["pr-summary"], committed, deps)).code, 1);
  assert.equal((await runCli(["pr-summary", "1"], committed, { ...deps, env: {} })).code, 2);
  assert.equal((await runCli(["pr-summary", "999"], committed, deps)).code, 5);
});

test("a comment command runs only for a listed user", async () => {
  const command = parseCommand("/rinavi pr-summary 1", "octo")!;
  const deps = { reader: fakeReader(world()), repository: REPO };
  assert.equal((await handleCommand(command, parseConfig("version: 1\n"), deps)).allowed, false);
  const allowed = await handleCommand(command, parseConfig("version: 1\nallowed_users: [octo]\n"), deps);
  assert.ok(allowed.allowed && allowed.markdown.includes("Changed files"));
});

test("AI cannot be switched on through config", async () => {
  const dir = mkdtempSync(join(tmpdir(), "intel-"));
  writeFileSync(join(dir, "c.yml"), "version: 1\nai: {enabled: true}\n");
  assert.equal((await runCli(["pr-summary", "1"], join(dir, "c.yml"), { env })).code, 2);
});
