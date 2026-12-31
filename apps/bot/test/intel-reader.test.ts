import assert from "node:assert/strict";
import { test } from "node:test";
import { createRepositoryReader, ReadError } from "../src/github/reader.ts";

type Call = { method: string; url: string; auth: boolean; body: string };
function mock(respond: (c: Call) => Response) {
  const calls: Call[] = [];
  const fetchImpl = async (url: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    const call = { method: init?.method ?? "GET", url: String(url), auth: headers.has("authorization"), body: String(init?.body ?? "") };
    calls.push(call);
    return respond(call);
  };
  return { calls, reader: createRepositoryReader({ token: "ghs_fixture", repository: "o/r", fetchImpl }) };
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test("lists are paginated to the end", async () => {
  const { reader, calls } = mock((c) =>
    json({ check_runs: Array.from({ length: new URL(c.url).searchParams.get("page") === "1" ? 100 : 3 }, () => ({ name: "x", status: "queued" })) }),
  );
  assert.equal((await reader.listCheckRuns("a".repeat(40))).length, 103);
  assert.equal(calls.length, 2);
});

test("review threads use one read-only query and follow cursors", async () => {
  const page = (next: boolean) => ({ data: { repository: { pullRequest: { reviewThreads: {
    pageInfo: { hasNextPage: next, endCursor: "c" },
    nodes: [{ isResolved: false, isOutdated: false, path: "a", line: 1, comments: { nodes: [{ url: "https://github.com/o/r/pull/1#discussion_r1" }] } }],
  } } } } });
  let n = 0;
  const { reader, calls } = mock(() => json(page(n++ === 0)));
  assert.equal((await reader.listReviewThreads(1)).length, 2);
  assert.ok(calls.every((c) => c.url === "https://api.github.com/graphql" && !/mutation/i.test(c.body)));
  const failed = mock(() => json({ errors: [{ message: "no" }] }));
  await assert.rejects(failed.reader.listReviewThreads(1), ReadError);
});

test("every REST call is a GET", async () => {
  const { reader, calls } = mock(() => json([]));
  await reader.listFiles(1);
  await reader.listCommits(1);
  await reader.listReviews(1);
  await reader.listOpenPullRequests();
  await reader.requiredChecks("main");
  assert.ok(calls.every((c) => c.method === "GET"));
});

test("a log redirect is followed without the token and only to GitHub's storage", async () => {
  const location = (to: string) => new Response(null, { status: 302, headers: { location: to } });
  const good = mock((c) => (new URL(c.url).hostname === "api.github.com" ? location("https://x.blob.core.windows.net/log?sig=1") : new Response("line\n")));
  assert.deepEqual(await good.reader.getJobLog(1), { text: "line\n", truncated: false });
  assert.deepEqual(good.calls.map((c) => c.auth), [true, false]);
  for (const to of ["http://x.blob.core.windows.net/a", "https://evil.example/a", "https://blob.core.windows.net.evil.example/a"]) {
    const bad = mock(() => location(to));
    await assert.rejects(bad.reader.getJobLog(1), ReadError);
    assert.equal(bad.calls.length, 1, to);
  }
});

test("a huge log keeps its end and says it was cut", async () => {
  const { reader } = mock((c) =>
    new URL(c.url).hostname === "api.github.com"
      ? new Response(null, { status: 302, headers: { location: "https://a.actions.githubusercontent.com/l" } })
      : new Response("x".repeat(3_000_000) + "\nTHE END"),
  );
  const log = await reader.getJobLog(1);
  assert.equal(log.truncated, true);
  assert.ok(log.text.endsWith("THE END") && log.text.length <= 1_000_000);
});

test("errors carry a kind and no token", async () => {
  for (const [status, kind] of [[404, "not_found"], [403, "forbidden"], [429, "rate_limited"], [500, "failed"]] as const) {
    const { reader } = mock(() => json({ message: "ghs_fixture" }, status));
    await assert.rejects(reader.getPullRequest(1), (e) => e instanceof ReadError && e.kind === kind && !e.message.includes("ghs_"));
  }
});
