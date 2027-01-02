import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runCli } from "../src/run.ts";
import { HEAD, issue, page, scan } from "./fixtures/codacy.ts";

const committed = fileURLToPath(new URL("../../../.github/rinavi-bot.yml", import.meta.url));
const temp = () => mkdtempSync(join(tmpdir(), "codacy-"));
const enabled = () => {
  const path = join(temp(), "bot.yml");
  writeFileSync(path, "version: 1\ncodacy: {enabled: true}\n");
  return path;
};
const noNetwork = async (): Promise<Response> => {
  throw new Error("network used");
};

test("the fixture dry run writes identical JSON and Markdown each time", async () => {
  const [a, b] = [temp(), temp()];
  for (const out of [a, b]) {
    const result = await runCli(["codacy-sync", "--dry-run", "--fixture", "--out", out], committed, {
      fetchImpl: noNetwork,
    });
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Dry run/);
  }
  for (const name of ["report.json", "summary.md"]) {
    assert.equal(readFileSync(join(a, name), "utf8"), readFileSync(join(b, name), "utf8"));
  }
  assert.equal(JSON.parse(readFileSync(join(a, "report.json"), "utf8")).synthetic, true);
});

test("there is no way to run without --dry-run", async () => {
  for (const args of [["codacy-sync"], ["codacy-sync", "--fixture"], ["codacy-sync", "--dry-run", "--import"]]) {
    assert.equal((await runCli(args, enabled(), { fetchImpl: noNetwork })).code, 1, args.join(" "));
  }
});

test("a live run needs the config switch, a token and a head SHA", async () => {
  const args = ["codacy-sync", "--dry-run", "--head-sha", HEAD, "--out", temp()];
  const env = { CODACY_API_TOKEN: "fixture-token-value" };
  const off = await runCli(args, committed, { env, fetchImpl: noNetwork });
  assert.equal(off.code, 2);
  assert.match(off.stderr, /codacy\.enabled/);
  const noToken = await runCli(args, enabled(), { env: {}, fetchImpl: noNetwork });
  assert.equal(noToken.code, 2);
  assert.match(noToken.stderr, /CODACY_API_TOKEN/);
  const badSha = await runCli(["codacy-sync", "--dry-run", "--head-sha", "main"], enabled(), { env });
  assert.equal(badSha.code, 1);
});

test("a live run only reads from Codacy and exits 4 when uncertain", async () => {
  const calls: string[] = [];
  const respond = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
  const out = temp();
  const run = (sha: string) =>
    runCli(["codacy-sync", "--dry-run", "--head-sha", sha, "--out", out], enabled(), {
      env: { CODACY_API_TOKEN: "fixture-token-value" },
      fetchImpl: async (url) => {
        calls.push(String(url));
        if (String(url).includes("ignoredIssues")) return respond(page([]));
        return respond(String(url).includes("issues/search") ? page([issue(1)]) : scan());
      },
    });
  const complete = await run(HEAD);
  assert.equal(complete.code, 0, complete.stderr);
  assert.equal((await run("c".repeat(40))).code, 4);
  assert.ok(calls.every((url) => url.startsWith("https://api.codacy.com/api/v3/analysis/")));
  const all = complete.stdout + complete.stderr + readFileSync(join(out, "report.json"), "utf8");
  assert.ok(!all.includes("fixture-token-value"));
});
