import assert from "node:assert/strict";
import { test } from "node:test";
import { CodacyError } from "../src/codacy/client.ts";
import { buildDryRunReport, renderMarkdown } from "../src/codacy/report.ts";
import { createCodacySource } from "../src/codacy/source.ts";
import { fakeApi, HEAD, issue, OLD, page, scan, type Scenario } from "./fixtures/codacy.ts";

const collect = (scenario: Scenario) =>
  createCodacySource(fakeApi(scenario)).collect({ repository: "o/r", branch: "main", headSha: HEAD });
const report = async (scenario: Scenario) => buildDryRunReport(await collect(scenario), { synthetic: true });

const uncertain = async (scenario: Scenario, reason: string) => {
  const result = await report(scenario);
  assert.equal(result.completeness, "uncertain", reason);
  assert.ok(result.reasons.includes(reason), `${reason} not in ${result.reasons.join()}`);
  assert.equal(result.counts.uncertain, result.counts.unique);
  return result;
};

test("all pages are fetched and counted", async () => {
  const result = await report({ pages: [page([issue(1), issue(2)], "1", 3), page([issue(3)], undefined, 3)] });
  assert.equal(result.completeness, "complete");
  assert.equal(result.counts.fetched, 3);
  assert.equal(result.counts.unique, 3);
  assert.equal(result.counts.uncertain, 0);
  assert.deepEqual(result.pagination, { complete: true, pages: 2, reportedTotal: 3 });
  assert.equal(result.importAuthorised, false);
});

test("an empty successful scan is complete with zero findings", async () => {
  const result = await report({ pages: [page([], undefined, 0)] });
  assert.equal(result.completeness, "complete");
  assert.equal(result.counts.fetched, 0);
});

test("duplicates across pages collapse the same way in any order", async () => {
  const forward = await report({ pages: [page([issue(1), issue(2)], "1"), page([issue(2), issue(1)])] });
  const backward = await report({ pages: [page([issue(2), issue(1)], "1"), page([issue(1), issue(2)])] });
  assert.equal(forward.counts.unique, 2);
  assert.equal(forward.counts.duplicates, 2);
  assert.equal(forward.completeness, "complete");
  assert.deepEqual(forward.findings, backward.findings);
});

test("the stable ID wins over moved lines, and a conflict is uncertain", async () => {
  const result = await uncertain({ pages: [page([issue(1), issue(1, { lineNumber: 9 })])] }, "conflicting_duplicates");
  assert.equal(result.counts.unique, 1);
});

test("without a stable ID, identity is rule, path and line, never the title", async () => {
  const noId = { resultDataId: undefined };
  const same = issue(1, noId);
  const otherLine = issue(1, { ...noId, lineNumber: 2 });
  const otherPath = issue(1, { ...noId, filePath: "src/other.ts" });
  const result = await report({ pages: [page([same, { ...same }, otherLine, otherPath])] });
  assert.equal(result.counts.unique, 3);
  assert.equal(result.counts.duplicates, 1);
  assert.ok(result.findings.every((f) => f.stableId === null));
});

test("PR-only, ignored and other-branch records are excluded", async () => {
  const result = await report({
    pages: [
      page([
        issue(1),
        { commitIssue: issue(2), deltaType: "Added" },
        issue(3, { pullRequestNumber: 7 }),
        issue(4),
        issue(5, { branchName: "feature" }),
      ]),
    ],
    ignored: [page([{ issueId: "issue-4" }])],
  });
  assert.deepEqual(result.counts.skipped, { total: 4, byReason: { ignored: 1, other_branch: 1, pull_request_only: 2 } });
  assert.equal(result.counts.eligible, 1);
  assert.deepEqual(result.findings.map((f) => f.stableId), ["1"]);
});

test("unsupported records are counted and make the result uncertain", async () => {
  const badSeverity = issue(2, { patternInfo: { id: "r", severityLevel: "Apocalyptic" } });
  const badPath = issue(3, { filePath: "../etc/passwd" });
  const result = await uncertain({ pages: [page([issue(1), badSeverity, badPath, null])] }, "unsupported_records");
  assert.deepEqual(result.counts.unsupported, { total: 3, byReason: { location: 1, record: 1, severity: 1 } });
  assert.equal(result.counts.fetched, result.counts.eligible + result.counts.skipped.total + result.counts.unsupported.total);
});

test("a scan that is not finished, current and on the default branch is never complete", async () => {
  const cases: Array<[unknown, string]> = [
    [scan({ sha: OLD }), "scan_stale"],
    [scan({ endedAnalysis: undefined }), "scan_in_progress"],
    [scan({ startedAnalysis: "2026-02-02T00:00:00Z" }), "scan_in_progress"],
    [scan({ endedAnalysis: "soon" }), "scan_in_progress"],
    [scan({}, { isDefault: false }), "branch_not_default"],
    [scan({}, { name: "dev" }), "branch_not_default"],
    [{ data: {} }, "scan_missing"],
  ];
  for (const [value, reason] of cases) await uncertain({ scans: [value], pages: [page([issue(1)])] }, reason);
});

test("a scan that changes during the fetch is uncertain", async () => {
  await uncertain({ scans: [scan(), scan({ endedAnalysis: "2026-02-01T00:09:00Z" })] }, "scan_changed_during_fetch");
});

test("partial pages, repeated cursors, errors and rate limits fail closed", async () => {
  await uncertain({ pages: [page([issue(1)], undefined, 2)] }, "total_mismatch");
  await uncertain({ pages: [page([issue(1)], "1"), page([issue(2)], "1")] }, "pagination_incomplete");
  const failed = await uncertain({ pages: [page([issue(1)], "1"), new CodacyError("http", 500)] }, "api_error");
  assert.equal(failed.counts.fetched, 1);
  assert.equal(failed.pagination.complete, false);
  await uncertain({ pages: [new CodacyError("rate_limited", 429)] }, "rate_limited");
  await uncertain({ scans: [new CodacyError("http", 401)] }, "api_error");
  await uncertain({ ignored: [new CodacyError("http", 500)] }, "api_error");
  await uncertain({ pages: [{ nope: true }] }, "api_error");
});

test("reports carry metadata only, redacted, and are identical on rerun", async () => {
  const secret = ["gh", "p_", "A1b2C3d4E5f6G7h8I9j0K1l2"].join("");
  const scenario: Scenario = {
    pages: [page([issue(1), issue(2, { patternInfo: { id: "r", title: `leak ${secret}`, severityLevel: "Info" } })])],
  };
  const first = await report(scenario);
  const text = JSON.stringify(first) + renderMarkdown(first);
  assert.ok(!text.includes("SENSITIVE") && !text.includes("example.invalid") && !text.includes(secret));
  assert.equal(JSON.stringify(first), JSON.stringify(await report(scenario)));
  assert.equal(first.findings[0]?.evidenceUrl, `https://github.com/o/r/blob/${HEAD}/src/file1.ts#L1-L1`);
  assert.equal(first.findings[0]?.firstSeen, null);
  assert.equal(first.counts.existingGitHubMatches, null);
});
