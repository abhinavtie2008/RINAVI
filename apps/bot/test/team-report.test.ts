import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { renderReport, type Report } from "../src/intel/facts.ts";
import { runCli } from "../src/run.ts";
import { codeownersOf } from "../src/team/codeowners.ts";
import { buildTeamReport, windowOf } from "../src/team/report.ts";
import { buildNextTasks, buildTriage } from "../src/team/tasks.ts";
import { context, issue, NOW, reader } from "./fixtures/team.ts";
import { pr, REPO, sha } from "./fixtures/intel.ts";
import { codeAlert } from "./fixtures/signals.ts";

const CONFIG = new URL("../../../.github/rinavi-bot.yml", import.meta.url).pathname;
const section = (report: Report, id: string) => report.sections.find((s) => s.id === id)!;
const text = (report: Report, id: string) => {
  const s = section(report, id);
  return [s.status, s.note ?? "", ...s.facts.map((f) => f.text)].join("\n");
};

test("the window is whole UTC days and reproducible", () => {
  assert.deepEqual(windowOf("weekly", NOW), { since: "2026-12-28", until: "2027-01-03", name: "rinavi-report-weekly-2027-01-04" });
  assert.deepEqual(windowOf("daily", NOW), { since: "2027-01-03", until: "2027-01-03", name: "rinavi-report-daily-2027-01-04" });
});

test("counts cover the window only and link to GitHub", async () => {
  const report = await buildTeamReport(
    "weekly",
    context({
      reader: reader(
        {
          closed: [
            { number: 5, title: "in", mergedAt: "2026-12-29T10:00:00Z", baseRef: "main", updatedAt: "2026-12-29T10:00:00Z" },
            { number: 6, title: "old", mergedAt: "2026-12-01T10:00:00Z", baseRef: "main", updatedAt: "2026-12-29T10:00:00Z" },
            { number: 7, title: "today", mergedAt: "2027-01-04T01:00:00Z", baseRef: "main", updatedAt: "2027-01-04T01:00:00Z" },
            { number: 8, title: "closed", mergedAt: null, baseRef: "main", updatedAt: "2026-12-29T10:00:00Z" },
          ],
          issues: [
            issue(1),
            issue(2, { createdAt: "2026-11-01T00:00:00Z", state: "closed", closedAt: "2026-12-30T00:00:00Z" }),
          ],
          branchRuns: [
            { id: 1, name: "CI", status: "completed", conclusion: "failure", headSha: sha("a"), url: "" },
            { id: 2, name: "CI", status: "completed", conclusion: "skipped", headSha: sha("a"), url: "" },
          ],
        },
        {},
        { codeAlerts: [codeAlert(1, { createdAt: "2026-12-30T00:00:00Z" })] },
      ),
    }),
  );
  assert.match(text(report, "merged"), /1 pull request/);
  assert.match(text(report, "merged"), /#5/);
  assert.doesNotMatch(text(report, "merged"), /#6|#7|#8/);
  assert.match(text(report, "issues"), /1 opened.*1 closed/s);
  assert.match(text(report, "ci"), /failure: 1/);
  assert.match(text(report, "ci"), /skipped: 1/);
  assert.match(text(report, "security"), /1 /);
  assert.match(report.subject, /2026-12-28\.\.2027-01-03.*main/);
  assert.match(section(report, "merged").facts[0]!.evidence[0]!.url, /merged%3A2026-12-28\.\.2027-01-03/);
  for (const s of report.sections) for (const f of s.facts) assert.ok(f.evidence.length > 0, s.id);
});

test("API errors, cut lists and missing configuration are unknown, never zero", async () => {
  const failed = await buildTeamReport(
    "weekly",
    context({ reader: reader({ failing: ["closed", "issues", "branchRuns"] }, {}, { failing: ["codeAlerts", "depAlerts"] }) }),
  );
  for (const id of ["merged", "issues", "ci", "security", "findings", "upcoming"]) {
    assert.equal(section(failed, id).status, "unknown", id);
  }
  assert.doesNotMatch(renderReport(failed), /\b0 (pull requests?|opened|closed)\b/);
  const cut = await buildTeamReport("weekly", context({ reader: reader({ truncated: ["closed"] }) }));
  assert.match(text(cut, "merged"), /at least|incomplete/i);
});

test("a stale checkout gives no documentation result, and public reports omit security", async () => {
  const stale = await buildTeamReport("weekly", context({ checkoutSha: sha("f") }));
  assert.equal(section(stale, "docs").status, "unknown");
  assert.match(text(stale, "docs"), /not the head of main/);
  const published = await buildTeamReport("weekly", context({ publicOutput: true }));
  assert.equal(section(published, "security").status, "unknown");
});

test("next tasks order by urgency and dependencies, and assign nothing", async () => {
  const report = await buildNextTasks(
    context({
      reader: reader(
        {
          issues: [
            issue(11, { labels: ["P2"] }),
            issue(12, { labels: ["P1"] }),
            issue(13, { labels: ["P0"], body: "Blocked by #11" }),
            issue(14, { labels: ["P0"], body: "Depends on #99" }),
          ],
        },
        { pulls: [pr(20), pr(21, { baseRef: "feat/20", headRef: "feat/21" }), pr(22, { draft: true })] },
      ),
    }),
  );
  const next = section(report, "next").facts.map((f) => f.text.split(" ")[1]);
  assert.deepEqual(next.slice(0, 3), ["#14", "#12", "#11"]);
  assert.match(text(report, "blocked"), /#13.*#11/s);
  assert.match(text(report, "blocked"), /#21.*#20/s);
  assert.doesNotMatch(text(report, "next"), /#22/);
  assert.match(section(report, "next").note!, /Suggestions only/);
});

test("affected areas and owners come from CODEOWNERS and team config", async () => {
  assert.deepEqual(codeownersOf("* @a\n/backend/ @b\n*.md @c\n", "backend/x.py"), ["@b"]);
  assert.deepEqual(codeownersOf("* @a\n/backend/ @b\n*.md @c\n", "docs/x.md"), ["@c"]);
  assert.deepEqual(codeownersOf("* @a\n", "deep/file.ts"), ["@a"]);
  const report = await buildNextTasks(
    context({ reader: reader({}, { pulls: [pr(20)] }) }, "team:\n  areas:\n    backend/: [dana]"),
  );
  assert.match(text(report, "next"), /backend.*dana/s);
});

test("triage flags unlabelled, unassigned, stale and repeated titles", async () => {
  const report = await buildTriage(
    context({
      reader: reader({
        issues: [issue(1, { title: "Same" }), issue(2, { title: "same " }), issue(3, { updatedAt: "2026-10-01T00:00:00Z", labels: ["x"], assignees: ["a"] })],
      }),
    }),
  );
  assert.match(text(report, "unlabelled"), /#1/);
  assert.match(text(report, "stale"), /#3/);
  assert.match(text(report, "duplicates"), /#1.*#2|#2.*#1/s);
});

test("a scheduled report is produced once per window", async () => {
  const out = mkdtempSync(join(tmpdir(), "weekly-"));
  const checkout = mkdtempSync(join(tmpdir(), "checkout-"));
  const base = { env: { GITHUB_TOKEN: "placeholder", GITHUB_REPOSITORY: REPO }, checkout, now: () => NOW };
  const first = await runCli(["report", "weekly", "--once", "--public", "--out", out], CONFIG, { ...base, reader: () => reader() });
  assert.equal(first.code, 0, first.stderr);
  assert.equal(readFileSync(join(out, "name.txt"), "utf8"), "rinavi-report-weekly-2027-01-04");
  const again = mkdtempSync(join(tmpdir(), "weekly-"));
  const second = await runCli(["report", "weekly", "--once", "--out", again], CONFIG, {
    ...base,
    reader: () => reader({ artifacts: ["rinavi-report-weekly-2027-01-04"] }),
  });
  assert.equal(second.code, 0);
  assert.equal(existsSync(join(again, "report.md")), false);
  const broken = await runCli(["report", "daily", "--once", "--out", again], CONFIG, {
    ...base,
    reader: () => reader({ failing: ["artifacts"] }),
  });
  assert.equal(broken.code, 5);
});
