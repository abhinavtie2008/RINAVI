import assert from "node:assert/strict";
import { test } from "node:test";
import { buildDependencyReport, parseUpdates } from "../src/signals/dependency.ts";
import type { Report } from "../src/intel/facts.ts";
import { fakeReader, pr, REPO, world } from "./fixtures/intel.ts";
import { auditReader, depAlert } from "./fixtures/signals.ts";

const grouped = {
  title: "chore(deps): bump the weekly group in /apps/web with 2 updates",
  body: [
    "Bumps the weekly group with 2 updates:",
    "",
    "| Package | From | To |",
    "| --- | --- | --- |",
    "| [next](https://github.com/vercel/next.js) | `16.5.1` | `16.5.3` |",
    "| [@types/node](https://example.invalid) | `26.6.11` | `26.6.12` |",
    "",
    "<blockquote>fixes GHSA-zzzz-yyyy-xxxx</blockquote>",
  ].join("\n"),
  headRef: "dependabot/npm_and_yarn/apps/web/weekly-abc",
  author: "dependabot[bot]",
};
const text = (report: Report, id: string) => {
  const s = report.sections.find((x) => x.id === id)!;
  return [s.status, s.note ?? "", ...s.facts.map((f) => f.text)].join("\n");
};
const build = (over: Parameters<typeof pr>[1], audit = auditReader()) =>
  buildDependencyReport(fakeReader(world({ pulls: [pr(7, over)] })), audit, REPO, 7);

test("single and grouped updates are parsed", () => {
  assert.deepEqual(parseUpdates("chore(deps-dev): bump minimatch from 11.0.10 to 11.0.31 in /apps/web", ""), [
    { name: "minimatch", from: "11.0.10", to: "11.0.31" },
  ]);
  assert.deepEqual(parseUpdates(grouped.title, grouped.body).map((u) => u.name), ["next", "@types/node"]);
});

test("a grouped update shows ecosystem, scope, versions, advisories and CI", async () => {
  const report = await build(grouped, auditReader({ depAlerts: [depAlert(5)] }));
  assert.match(text(report, "scope"), /npm/);
  assert.match(text(report, "scope"), /group `weekly`/);
  assert.match(text(report, "packages"), /next.*16\.5\.1.*16\.5\.3/);
  assert.match(text(report, "advisories"), /dependabot:5/);
  assert.match(text(report, "advisories"), /GHSA-zzzz-yyyy-xxxx.*not confirmed/);
  assert.ok(report.sections.some((s) => s.id === "checks"));
});

test("unreadable alerts and a short package list are not reported as complete", async () => {
  const report = await build(
    { ...grouped, title: grouped.title.replace("2 updates", "5 updates") },
    auditReader({ failing: ["depAlerts"] }),
  );
  assert.equal(report.sections.find((s) => s.id === "advisories")!.status, "unknown");
  assert.match(text(report, "packages"), /2 of 5/);
});

test("another author's pull request is not treated as a Dependabot update", async () => {
  const report = await build({ ...grouped, author: "someone" });
  assert.equal(report.sections.find((s) => s.id === "packages")!.status, "unknown");
  assert.match(text(report, "packages"), /not opened by Dependabot/);
});
