import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyLog, diagnoseCi } from "../src/intel/diagnosis.ts";
import { fakeReader, pr, REPO, sha, url, world, type World } from "./fixtures/intel.ts";

const step = (name: string, conclusion: string, at: string) => ({
  number: 2, name, conclusion, startedAt: `2026-01-01T00:0${at}:00Z`, completedAt: `2026-01-01T00:0${at}:30Z`,
});
const job = (over: Partial<World["jobs"][number]> = {}) => ({
  id: 9, name: "bot", status: "completed", conclusion: "failure", url: url("actions/runs/5000000000/job/9"),
  steps: [step("Tests", "failure", "1")], ...over,
});
const run = { id: 5_000_000_000, name: "CI", status: "completed", conclusion: "failure", headSha: sha("a"), url: url("actions/runs/5000000000") };
const at = (line: string, minute = "1") => `2026-01-01T00:0${minute}:05.000Z ${line}`;
const diagnose = async (log: string | null, over: Partial<World> = {}, target = run.id) => {
  const data = world({ runs: [run], jobs: [job()], logs: log === null ? {} : { 9: { text: log, truncated: false } }, ...over });
  const report = await diagnoseCi(fakeReader(data), REPO, target);
  return { report, text: report.sections.flatMap((s) => s.facts.map((f) => f.text)).join("\n") };
};

test("each cause is named only when the log supports it", () => {
  const cases: Array<[string, string]> = [
    ["AssertionError [ERR_ASSERTION]: nope", "test"],
    ["FAILED tests/test_a.py::test_x - assert 1 == 2", "test"],
    ["src/a.ts(1,2): error TS2322: bad type", "application"],
    ["SyntaxError: Unexpected token", "application"],
    ["The runner has received a shutdown signal.", "runner"],
    ["write failed: No space left on device", "runner"],
    ["npm error code ECONNRESET", "environment"],
    ["curl: (6) Could not resolve host: pypi.org", "environment"],
    ["Process completed with exit code 1.", "inconclusive"],
    ["", "inconclusive"],
  ];
  for (const [line, expected] of cases) assert.equal(classifyLog(line).category, expected, line);
  assert.equal(classifyLog("AssertionError\nnpm error code ECONNRESET").category, "inconclusive");
});

test("a failed job is grouped with its failed step and linked", async () => {
  const { text, report } = await diagnose([at("✖ failing tests:"), at("AssertionError: x")].join("\n"));
  assert.match(text, /bot.*Tests/);
  assert.match(text, /likely test/);
  const links = report.sections.flatMap((s) => s.facts.flatMap((f) => f.evidence.map((e) => e.url)));
  assert.ok(links.some((l) => l.includes("/job/9#step:2:")));
});

test("lines outside the failed step do not decide the cause", async () => {
  const { text } = await diagnose([at("npm error code ECONNRESET", "0"), at("Process completed with exit code 1.")].join("\n"));
  assert.match(text, /inconclusive/);
});

test("a missing or truncated log is inconclusive", async () => {
  assert.match((await diagnose(null)).text, /inconclusive.*log/i);
  const data = { logs: { 9: { text: at("…"), truncated: true } } };
  assert.match((await diagnose("", data)).text, /truncated/);
});

test("secrets in log excerpts are redacted", async () => {
  const { text } = await diagnose(at("AssertionError: token=ghp_abcdefghij1234567890ABCD"));
  assert.ok(!text.includes("ghp_abc"));
});

test("cancelled and skipped jobs stay distinct and nothing failed is not success", async () => {
  const jobs = [job({ id: 1, name: "a", conclusion: "cancelled", steps: [] }), job({ id: 2, name: "b", conclusion: "skipped", steps: [] })];
  const { text } = await diagnose(null, { jobs });
  assert.match(text, /a.*cancelled/);
  assert.match(text, /b.*skipped/);
  assert.doesNotMatch(text, /success/);
});

test("a small number is a pull request and uses its head commit", async () => {
  const { text } = await diagnose(at("AssertionError"), { pulls: [pr(7)] }, 7);
  assert.match(text, /likely test/);
});
