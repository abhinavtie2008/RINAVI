import assert from "node:assert/strict";
import { test } from "node:test";
import { createMockGitHubReader } from "../src/github/mock.ts";

const sha = "1".repeat(40);
const reader = createMockGitHubReader({
  repository: "o/r",
  checkRuns: { [sha]: [{ name: "web", status: "completed", conclusion: "success" }] },
  pullRequests: [{ number: 1, title: "t", headSha: sha, draft: true }],
});

test("the mock returns fixture data as copies", async () => {
  const runs = await reader.listCheckRuns("o/r", sha);
  assert.equal(runs.length, 1);
  runs[0]!.conclusion = "failure";
  assert.equal((await reader.listCheckRuns("o/r", sha))[0]?.conclusion, "success");
  assert.equal((await reader.listOpenPullRequests("o/r")).length, 1);
});

test("unknown repositories and commits are not invented", async () => {
  await assert.rejects(reader.listCheckRuns("o/other", sha));
  assert.deepEqual(await reader.listCheckRuns("o/r", "2".repeat(40)), []);
  assert.deepEqual(await reader.listCheckRuns("o/r", "constructor"), []);
});

test("the adapter exposes no write operation", () => {
  assert.deepEqual(Object.keys(reader).sort(), ["listCheckRuns", "listOpenPullRequests"]);
});
