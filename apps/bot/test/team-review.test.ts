// Regressions from the independent review of the team commands.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createRepositoryReader } from "../src/github/reader.ts";
import { renderReport, type Report } from "../src/intel/facts.ts";
import { codeownersOf } from "../src/team/codeowners.ts";
import { handleEvent } from "../src/team/event.ts";
import { explain } from "../src/team/explain.ts";
import { buildTeamReport } from "../src/team/report.ts";
import { buildNextTasks, buildTriage } from "../src/team/tasks.ts";
import { context, issue, reader } from "./fixtures/team.ts";
import { pr, REPO } from "./fixtures/intel.ts";

const section = (report: Report, id: string) => report.sections.find((s) => s.id === id)!;
const text = (report: Report, id: string) => section(report, id).facts.map((f) => f.text).join("\n");
const json = (body: unknown) => new Response(JSON.stringify(body));
const client = (reply: () => Response) =>
  createRepositoryReader({ token: "placeholder", repository: REPO, sleep: async () => {}, fetchImpl: async () => reply() });

const run = (id: number, over: Record<string, unknown> = {}) => ({
  id,
  name: "CI",
  event: "push",
  path: ".github/workflows/ci.yml",
  conclusion: "success",
  head_repository: { full_name: REPO },
  ...over,
});

test("only this repository's own CI runs on main are counted", async () => {
  const runs = [
    run(1),
    run(2, { head_repository: { full_name: "mallory/fork" } }),
    run(3, { event: "issue_comment" }),
    run(4, { event: "pull_request" }),
    run(5, { event: "schedule", path: ".github/workflows/rinavi-bot-reports.yml" }),
    run(6, { event: "dynamic", path: "dynamic/github-code-scanning/codeql" }),
  ];
  const list = await client(() => json({ total_count: 6, workflow_runs: runs })).listBranchRuns("main", "a", "b");
  assert.deepEqual(list.items.map((r) => r.id), [1, 6]);
  assert.equal(list.truncated, false);
  const capped = await client(() => json({ total_count: 1500, workflow_runs: [run(1)] })).listBranchRuns("main", "a", "b");
  assert.equal(capped.truncated, true);
});

test("an artifact from a fork or another branch does not mark work done", async () => {
  const from = (head: number, branch: string) =>
    client(() =>
      json({ artifacts: [{ expired: false, workflow_run: { repository_id: 1, head_repository_id: head, head_branch: branch } }] }),
    ).hasArtifact("x");
  assert.equal(await from(999, "main"), false);
  assert.equal(await from(1, "evil"), false);
  assert.equal(await from(1, "main"), true);
});

test("a secondary rate limit is not reported as forbidden", async () => {
  const limited = () =>
    new Response("{}", { status: 403, headers: { "retry-after": "1", "x-ratelimit-remaining": "40" } });
  await assert.rejects(client(limited).listOpenPullRequests(), /rate_limited/);
});

test("a cut issue list is never 'none found'", async () => {
  const ctx = context({ reader: reader({ truncated: ["issues"] }, { pulls: [] }) });
  for (const report of [await buildTriage(ctx), await buildNextTasks(ctx)]) {
    for (const s of report.sections) assert.equal(s.status, "unknown", s.id);
    assert.doesNotMatch(renderReport(report), /None found/);
  }
});

test("documentation counts past the list limit are not cut short", async () => {
  const checkout = mkdtempSync(join(tmpdir(), "docs-"));
  mkdirSync(join(checkout, "docs"));
  const lines = Array.from({ length: 150 }, (_, i) => `See \`docs/gone-${i}.md\`.`);
  writeFileSync(join(checkout, "docs", "a.md"), lines.join("\n"));
  const report = await buildTeamReport("weekly", context({ checkout }));
  assert.match(text(report, "docs"), /paths that do not exist: 150 found/);
});

test("explain covers a folder, and says unknown for files it could not read", async () => {
  const checkout = mkdtempSync(join(tmpdir(), "tree-"));
  mkdirSync(join(checkout, "src"));
  const files = { "src/a.ts": 'import "./b.ts";\n', "src/b.ts": "export {};\n" };
  const tree = Object.entries(files).map(([path, body]) => {
    writeFileSync(join(checkout, path), body);
    return { path, sha: createHash("sha1").update(`blob ${body.length}\0${body}`).digest("hex") };
  });
  const withTree = (entries: typeof tree) => ({ ...reader(), listTree: async () => entries });
  const folder = await explain(context({ checkout, reader: withTree(tree) }), "src");
  assert.match(folder, /`src\/a\.ts` imports `src\/b\.ts`/);
  const stale = await explain(context({ checkout, reader: withTree([{ path: "src/b.ts", sha: "0".repeat(40) }]) }), "src/b.ts");
  assert.match(stale.split("## Imports, tests and links")[1]!, /Unknown/);
  assert.match(stale.split("## Owners")[1]!.split("##")[0]!, /Unknown/);
});

test("only this repository's branches stack, and every listed blocker counts", async () => {
  const report = await buildNextTasks(
    context({
      reader: reader(
        {
          issues: [
            issue(11, { labels: ["p0"] }),
            issue(12),
            issue(13, { body: "Blocked by #99, #12 and #11" }),
            issue(14, { body: "<!-- blocked by #12 -->\nThis is not blocked by #12" }),
          ],
        },
        { pulls: [pr(20, { baseRef: "release/1" }), pr(99, { headRef: "release/1", headRepository: "mallory/fork" })] },
      ),
    }),
  );
  assert.match(text(report, "blocked"), /#13 is blocked by #99, #12, #11/);
  assert.doesNotMatch(text(report, "blocked"), /#14|#20/);
  assert.match(text(report, "next"), /#11 `Issue 11`: priority `p0`/);
});

test("refused comments leave no artifact behind", async () => {
  const event = (body: string, login: string) => ({
    action: "created",
    comment: { id: 5, body, user: { login, type: "User" } },
    repository: { full_name: REPO },
  });
  for (const e of [event("/rinavi status", "mallory"), event("/rinavi nonsense", "mallory")]) {
    assert.equal((await handleEvent(e, context())).name, undefined);
  }
});

test("a CODEOWNERS wildcard does not reach into subfolders", () => {
  assert.deepEqual(codeownersOf("docs/* @a\n", "docs/x.md"), ["@a"]);
  assert.deepEqual(codeownersOf("docs/* @a\n", "docs/deep/x.md"), []);
});
