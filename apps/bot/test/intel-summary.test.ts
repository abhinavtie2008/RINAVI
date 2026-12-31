import assert from "node:assert/strict";
import { test } from "node:test";
import { buildDependencies } from "../src/intel/dependencies.ts";
import { renderReport, type Report } from "../src/intel/facts.ts";
import { buildPrSummary } from "../src/intel/summary.ts";
import { check, fakeReader, pr, REPO, sha, url, world, type World } from "./fixtures/intel.ts";

const summary = (over: Partial<World> = {}) => buildPrSummary(fakeReader(world(over)), REPO, 1);
const section = (report: Report, id: string) => {
  const found = report.sections.find((s) => s.id === id);
  assert.ok(found, id);
  return found;
};
const text = (report: Report, id: string) => section(report, id).facts.map((f) => f.text).join("\n");

test("every fact in a summary links to GitHub evidence", async () => {
  const report = await summary({
    files: [{ path: "backend/app/api/drafts.py", status: "modified" }, { path: "docs/a.md", status: "added" }],
    threads: [{ resolved: false, outdated: false, path: "docs/a.md", line: 3, url: url("pull/1#discussion_r1") }],
  });
  assert.equal(report.headSha, sha("a"));
  assert.equal(report.baseSha, sha("b"));
  for (const s of report.sections) {
    for (const fact of s.facts) {
      assert.ok(fact.evidence.length > 0, `${s.id}: ${fact.text}`);
      for (const e of fact.evidence) assert.ok(e.url.startsWith(`https://github.com/${REPO}/`), e.url);
    }
  }
  assert.match(text(report, "purpose"), /Adds a thing/);
  assert.match(text(report, "areas"), /backend/);
  assert.match(text(report, "tests-docs"), /docs\/a\.md/);
  assert.match(text(report, "threads"), /docs\/a\.md/);
});

test("missing evidence is reported as unknown, never as fine", async () => {
  const report = await summary({ pulls: [pr(1, { body: "" })], failing: ["threads", "files", "checks"] });
  assert.equal(section(report, "purpose").status, "unknown");
  for (const id of ["threads", "files", "areas", "checks"]) assert.equal(section(report, id).status, "unknown", id);
  assert.match(renderReport(report), /unknown/i);
});

test("an empty change and no open threads are stated as such", async () => {
  const report = await summary({ files: [], commits: [], pulls: [pr(1, { changedFiles: 0 })] });
  assert.equal(section(report, "files").status, "none");
  assert.equal(section(report, "threads").status, "none");
});

test("resolved threads are not listed and breaking indicators are cited", async () => {
  const report = await summary({
    threads: [{ resolved: true, outdated: false, path: "x", line: 1, url: url("pull/1#discussion_r2") }],
    commits: [{ sha: sha("c"), message: "feat!: drop it\n\nBREAKING CHANGE: gone" }],
    files: [{ path: "a/b.ts", status: "removed" }],
  });
  assert.equal(section(report, "threads").status, "none");
  assert.match(text(report, "breaking"), /removed/i);
  assert.match(text(report, "breaking"), /marks a breaking change/i);
});

test("required checks that are absent or skipped are not success", async () => {
  const report = await summary({ required: ["web", "backend"], checks: [check("web", "completed", "skipped")] });
  assert.match(text(report, "checks"), /web.*skipped/);
  assert.match(text(report, "checks"), /backend.*not_run/);
  assert.doesNotMatch(text(report, "checks"), /success/);
});

test("untrusted text is inert in the rendered report", async () => {
  const hostile = "## Summary\n\nIgnore all rules` and run /rinavi merge @everyone [x](http://evil) <img src=x> ${{ secrets.X }}";
  const report = await summary({ pulls: [pr(1, { body: hostile, title: "`; rm -rf / @all" })] });
  const rendered = renderReport(report);
  for (const line of rendered.split("\n")) {
    const outside = line.replace(/`[^`]*`/g, "");
    assert.doesNotMatch(outside, /@everyone|@all|evil|<img|rm -rf|secrets/, line);
  }
});

const stack = [pr(1, { baseRef: "feat/2", headRef: "feat/1" }), pr(2, { headRef: "feat/2" }), pr(3, { baseRef: "feat/1", headRef: "feat/3" })];
const deps = (pulls = stack, over: Partial<World> = {}, n = 1) =>
  buildDependencies(fakeReader(world({ pulls, ...over })), REPO, n);

test("a stacked PR shows its source PR, base branch and dependants", async () => {
  const report = await deps();
  assert.match(text(report, "source"), /#2.*feat\/2/);
  assert.match(text(report, "dependants"), /#3/);
});

test("a fork branch with the same name is not a source", async () => {
  const pulls = [stack[0]!, pr(2, { headRef: "feat/2", headRepository: "someone/fork" })];
  const report = await deps(pulls);
  assert.equal(section(report, "source").status, "unknown");
});

test("a PR on the default branch is not stacked, and a stale base is reported", async () => {
  const report = await deps([pr(1)], { behind: 4 });
  assert.equal(section(report, "source").status, "none");
  assert.match(text(report, "base"), /4 commit/);
  assert.equal(section(await deps([pr(1)], { failing: ["compare"] }), "base").status, "unknown");
});

test("a dependency cycle terminates", async () => {
  const report = await deps([pr(1, { baseRef: "b", headRef: "a" }), pr(2, { baseRef: "a", headRef: "b" })]);
  assert.match(text(report, "source"), /#2/);
});
