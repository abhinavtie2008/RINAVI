// Cases found by the independent review of phase 0.3.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createMockReasoningProvider, explainReport } from "../src/ai/reasoning.ts";
import { buildEvidence } from "../src/evidence/evidence.ts";
import { buildDependencies } from "../src/intel/dependencies.ts";
import { classifyLog, diagnoseCi } from "../src/intel/diagnosis.ts";
import { link, renderReport, type Report } from "../src/intel/facts.ts";
import { buildGraph } from "../src/intel/graph.ts";
import { buildPrSummary } from "../src/intel/summary.ts";
import { fakeReader, pr, REPO, sha, world } from "./fixtures/intel.ts";

const textOf = (report: Report, id: string) => {
  const s = report.sections.find((x) => x.id === id)!;
  return [s.status, s.note ?? "", ...s.facts.map((f) => f.text)].join("\n");
};

test("lines that report no failure are not signals", () => {
  for (const line of [
    "0 failed, 9 passed",
    "Tests: 0 failed, 12 passed",
    "Found 0 errors. Watching for file changes.",
    "✔ rejects with TypeError: bad input (2ms)",
    "  ✓ reports SyntaxError: unexpected token",
    "ok 3 - throws AssertionError",
    "tests/test_a.py::test_raises_TypeError: PASSED TypeError: x",
  ]) {
    assert.equal(classifyLog(line).category, "inconclusive", line);
  }
  assert.equal(classifyLog("Tests: 2 failed, 12 passed").category, "test");
  assert.equal(classifyLog("Found 3 errors.").category, "application");
});

test("a failed job with no failed step stays inconclusive", async () => {
  const reader = fakeReader(world({
    pulls: [pr(7)],
    runs: [{ id: 5_000_000_000, name: "CI", status: "completed", conclusion: "failure", headSha: sha("b"), url: "" }],
    jobs: [{
      id: 9, name: "web", status: "completed", conclusion: "timed_out", url: "",
      steps: [{ number: 1, name: "install", conclusion: "cancelled", startedAt: null, completedAt: null }],
    }],
    logs: { 9: { text: "ECONNRESET, retrying\n", truncated: false } },
  }));
  const jobs = textOf(await diagnoseCi(reader, REPO, 7), "jobs");
  assert.match(jobs, /inconclusive/i);
  assert.doesNotMatch(jobs, /likely (test|application|runner|environment)/i);
});

test("a hostile commit message is scanned quickly", { timeout: 20_000 }, async () => {
  const reader = fakeReader(world({ pulls: [pr(7)], commits: [{ sha: sha("b"), message: "a(\n".repeat(40_000) }] }));
  const started = Date.now();
  await buildPrSummary(reader, REPO, 7);
  assert.ok(Date.now() - started < 3000);
});

test("a long-lived base branch is not taken for a stack", async () => {
  const release = pr(2, { headRef: "develop", baseRef: "main" });
  const feature = pr(7, { baseRef: "develop", headRef: "feat/x" });
  const report = await buildDependencies(fakeReader(world({ pulls: [feature, release] })), REPO, 7);
  assert.doesNotMatch(textOf(report, "source"), /stacked on #2/);
  assert.match(textOf(report, "source"), /long-lived/);
});

test("every cut list says so", async () => {
  const many = <T>(f: (i: number) => T) => Array.from({ length: 150 }, (_, i) => f(i));
  const url = "";
  const report = await buildPrSummary(
    fakeReader(world({
      pulls: [pr(7, { changedFiles: 150 })],
      commits: many(() => ({ sha: sha("b"), message: "feat!: x" })),
      files: many((i) => ({ path: `docs/${i}.md`, status: "removed" })),
      reviews: many(() => ({ author: "a", state: "COMMENTED", url })),
      threads: many(() => ({ resolved: false, outdated: false, path: "a.ts", line: 1, url })),
    })),
    REPO,
    7,
  );
  for (const id of ["commits", "files", "tests-docs", "breaking", "threads", "reviews"]) {
    assert.match(textOf(report, id), /not shown/, id);
  }
});

test("a file name cannot end an evidence link early", () => {
  const path = "a)*www.evil.example(";
  assert.doesNotMatch(link(REPO, `blob/${sha("b")}/${path}`, "file").url, /[()*]/);
  const evidence = buildEvidence({ repository: REPO, commitSha: sha("b"), path, startLine: 1, endLine: 1 });
  assert.doesNotMatch(evidence.url, /[()*]/);
});

test("parenthesised Python imports are read", () => {
  const graph = buildGraph(REPO, sha("b"), [
    { path: "backend/tests/test_x.py", content: "from app.services import (\n    drafts,\n    audit as a,\n)\n" },
    { path: "backend/app/services/drafts.py", content: "" },
    { path: "backend/app/services/audit.py", content: "" },
  ]);
  assert.equal(graph.relations.filter((r) => r.kind === "tests").length, 2);
});

test("a number is not supported by a longer number", async () => {
  const report: Report = {
    schemaVersion: 1, kind: "pr-summary", repository: REPO, subject: "#12", baseSha: null, headSha: null,
    sections: [{ id: "a", title: "A", status: "known", facts: [{ text: "#12 changed", evidence: [] }] }],
  };
  const provider = createMockReasoningProvider({ claims: [{ text: "See #1", facts: ["f1"] }] });
  assert.equal((await explainReport(report, provider, true)).status, "rejected");
});

test("empty sections say none found, and job links are not called commits", async () => {
  const report = await buildPrSummary(
    fakeReader(world({
      pulls: [pr(7)],
      checks: [{ name: "web", status: "completed", conclusion: "success", url: `https://github.com/${REPO}/runs/1` }],
    })),
    REPO,
    7,
  );
  assert.match(renderReport(report), /None found\. Finding none is not proof/);
  assert.equal(report.sections.find((s) => s.id === "checks")!.facts[0]!.evidence[0]!.label, "check");
});
