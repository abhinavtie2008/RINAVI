// Cases found by the independent review of phase 0.4.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { renderReport, type Report } from "../src/intel/facts.ts";
import { runCli } from "../src/run.ts";
import { buildDependencyReport } from "../src/signals/dependency.ts";
import { auditDocs, readDocs } from "../src/signals/docs.ts";
import { buildSecurityReport } from "../src/signals/security.ts";
import { fakeReader, pr, REPO, world } from "./fixtures/intel.ts";
import { auditReader, codeAlert, depAlert, HEAD, type SignalWorld } from "./fixtures/signals.ts";

const CONFIG = new URL("../../../.github/rinavi-bot.yml", import.meta.url).pathname;
const section = (report: Report, id: string) => report.sections.find((s) => s.id === id)!;
const repo = (files: Record<string, string>) => {
  const root = mkdtempSync(join(tmpdir(), "review-"));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
};
const audit = (files: Record<string, string>, reader = auditReader()) => {
  const root = repo(files);
  return auditDocs({ root, docs: readDocs(root), repository: REPO, commitSha: HEAD, reader });
};
const security = (over: Partial<SignalWorld> = {}) =>
  buildSecurityReport({
    reader: auditReader(over),
    repository: REPO,
    branch: "main",
    workflows: [],
    codacy: { status: "not_run" },
    now: new Date("2026-12-31T00:00:00Z"),
  });
const inert = (report: Report) => renderReport(report).replace(/`[^`\n]*`/g, "");

test("advisories are unknown when nothing could be compared", async () => {
  const build = (over: Parameters<typeof pr>[1], audited = auditReader()) =>
    buildDependencyReport(fakeReader(world({ pulls: [pr(7, over)] })), audited, REPO, 7);
  const dependabot = { author: "dependabot[bot]", headRef: "dependabot/pip/backend/x", title: "bump x from 1 to 2" };
  assert.equal(section(await build({ author: "someone" }), "advisories").status, "unknown");
  assert.equal(section(await build({ ...dependabot, title: "update things" }), "advisories").status, "unknown");
  assert.equal(section(await build(dependabot, auditReader({ truncated: ["depAlerts"] })), "advisories").status, "unknown");
  const named = await build(
    { ...dependabot, title: "bump typing-extensions from 1 to 2" },
    auditReader({ depAlerts: [depAlert(1, { package: "typing_extensions", ecosystem: "pip" }), depAlert(2, { package: "typing-extensions", ecosystem: "npm" })] }),
  );
  assert.deepEqual(section(named, "advisories").facts.map((f) => f.text.split(":")[1]), ["1"]);
});

test("a scanner's own name cannot add links or mentions", async () => {
  const report = await security({ codeAlerts: [codeAlert(1, { tool: "x @org/team [click](https://evil.example)" })] });
  assert.doesNotMatch(inert(report).replace(/\]\(https:\/\/github\.com\/[^)\s]*\)/g, "]"), /@org|evil\.example/);
});

test("a file name cannot add links or mentions through an evidence label", async () => {
  const report = await audit({ "docs/a](https:evil.example) @team.md": "see `scripts/gone.py`\n" });
  const labels = report.sections.flatMap((s) => s.facts.flatMap((f) => f.evidence.map(() => f)));
  assert.ok(labels.length);
  assert.doesNotMatch(renderReport(report).replace(/\(https:\/\/github\.com\/[^)\s]*\)/g, ""), /\]\(https:evil|@team/);
});

test("many matching lines do not exhaust memory", { timeout: 30_000 }, async () => {
  const report = await audit({
    "docs/compliance/a.md": "session ttl 1 day\n".repeat(20_000),
    "docs/compliance/b.md": "session ttl 2 days\n".repeat(8_000),
  });
  assert.equal(section(report, "governance").facts.length, 1);
});

test("branch names with slashes, and a sentence's full stop, are not misread", async () => {
  const report = await audit(
    { "docs/a.md": `https://github.com/${REPO}/tree/feat/bot/docs and https://github.com/${REPO}/tree/main.\n` },
    auditReader({ branches: ["main", "feat/bot"] }),
  );
  assert.equal(section(report, "references").status, "none");
});

test("unreadable analyses are unknown, and no severity is empty while a scanner is missing", async () => {
  const unread = await security({ failing: ["analyses"] });
  assert.match(section(unread, "coverage").facts.map((f) => f.text).join("\n"), /Scorecard: unknown/);
  for (const id of ["critical", "high", "medium", "low", "unknown"]) {
    assert.equal(section(await security(), id).status, "unknown", id);
  }
  assert.doesNotMatch(renderReport(await security()), /None found/);
});

test("text that was not read is said, not reported as nothing found", async () => {
  const big = await audit({ "docs/big.md": "x\n".repeat(300_000) });
  for (const id of ["drift", "architecture", "governance"]) assert.equal(section(big, id).status, "unknown", id);
  assert.match(section(big, "drift").note!, /docs\/big\.md/);
  const shas = Array.from({ length: 120 }, (_, i) => `a${String(i).padStart(7, "0")}`);
  const doc = shas.map((s) => `commit \`${s}\``).join("\n");
  const many = await audit({ "docs/a.md": doc }, auditReader({ commits: shas }));
  assert.equal(section(many, "references").status, "unknown");
});

test("a symlinked report file is not followed", async () => {
  const root = repo({ "docs/compliance/terms.md": "keep\n" });
  mkdirSync(join(root, "apps/bot/bot-report"), { recursive: true });
  symlinkSync(join(root, "docs/compliance/terms.md"), join(root, "apps/bot/bot-report/report.md"));
  const result = await runCli(["docs-audit", "--commit", HEAD], CONFIG, { env: {}, checkout: root });
  assert.equal(result.code, 5);
  assert.equal(readFileSync(join(root, "docs/compliance/terms.md"), "utf8"), "keep\n");
});
