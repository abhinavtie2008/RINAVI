import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { validateReport } from "../src/findings/report.ts";
import { runCli } from "../src/run.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const guard = pathToFileURL(join(root, "test/helpers/no-network.mjs")).href;
const run = (...args: string[]) =>
  spawnSync(process.execPath, ["--import", guard, join(root, "src/cli.ts"), ...args], {
    encoding: "utf8",
    env: {},
    cwd: root,
  });

test("status --fixture prints a valid evidence-linked report offline with no secrets", () => {
  const result = run("status", "--fixture");
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.deepEqual(validateReport(report), []);
  assert.equal(report.synthetic, true);
  assert.match(report.findings[0].evidence[0].url, /\/blob\/[0-9a-f]{40}\/.+#L\d+-L\d+$/);
  assert.equal(report.ci.allPassed, false);
  const states = new Set(report.ci.checks.map((c: { state: string }) => c.state));
  assert.ok(states.has("skipped") && states.has("not_run"));
});

test("output is deterministic", () => {
  assert.equal(run("status", "--fixture").stdout, run("status", "--fixture").stdout);
});

test("anything else is refused", () => {
  for (const args of [[], ["status"], ["merge", "--fixture"], ["status", "--fixture", "--live"]]) {
    const result = run(...args);
    assert.equal(result.status, 1, args.join(" "));
    assert.equal(result.stdout, "");
  }
});

test("the report validator rejects a broken report", () => {
  const report = JSON.parse(run("status", "--fixture").stdout);
  assert.notDeepEqual(validateReport(null), []);
  assert.notDeepEqual(validateReport({ ...report, extra: 1 }), []);
  assert.notDeepEqual(validateReport({ ...report, commitSha: "main" }), []);
  assert.notDeepEqual(validateReport({ ...report, findings: [{ ...report.findings[0], evidence: [] }] }), []);
  assert.notDeepEqual(validateReport({ ...report, ci: { ...report.ci, allPassed: true } }), []);
  assert.notDeepEqual(validateReport({ ...report, ci: { allPassed: true, checks: [] } }), []);
});

test("the source imports no network, process or shell module", () => {
  const src = join(root, "src");
  for (const file of readdirSync(src, { recursive: true, encoding: "utf8" })) {
    if (!file.endsWith(".ts")) continue;
    const text = readFileSync(join(src, file), "utf8");
    assert.doesNotMatch(text, /node:(http2?|https|net|tls|dgram|dns|child_process)|\bfetch\s*\(/, file);
    // These two clients are the only places that may reach the network.
    const readers = ["codacy/client.ts", "github/reader.ts"];
    if (!readers.includes(file.replaceAll("\\", "/"))) assert.doesNotMatch(text, /globalThis\.fetch/, file);
  }
});

test("an invalid or missing config fails closed with no report", async () => {
  const result = await runCli(["status", "--fixture"], join(root, "no-such-config.yml"));
  assert.equal(result.code, 2);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /config/);
});
