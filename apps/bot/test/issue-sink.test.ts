import assert from "node:assert/strict";
import { test } from "node:test";
import { createIssueSink, createRunReader, SinkError } from "../src/github/issue-sink.ts";

type Call = { method: string; url: string; body: string };

function mockFetch(respond: (call: Call) => Response) {
  const calls: Call[] = [];
  const fetchImpl = async (url: string, init?: RequestInit) => {
    const call = { method: init?.method ?? "GET", url: String(url), body: String(init?.body ?? "") };
    calls.push(call);
    return respond(call);
  };
  return { calls, fetchImpl };
}
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const raw = (n: number, over: object = {}) => ({
  number: n, title: "t", body: null, state: "open", labels: [{ name: "rinavi-bot" }], user: { login: "a", type: "Bot" }, ...over,
});
const sinkFor = (fetchImpl: ReturnType<typeof mockFetch>["fetchImpl"]) =>
  createIssueSink({ token: "ghs_fixture", repository: "o/r", fetchImpl });

test("lists every page and marks pull requests", async () => {
  const first = Array.from({ length: 100 }, (_, i) => raw(i + 1));
  const { fetchImpl, calls } = mockFetch((c) =>
    json(new URL(c.url).searchParams.get("page") === "1" ? first : [raw(101, { pull_request: {} })]),
  );
  const issues = await sinkFor(fetchImpl).listIssues();
  assert.equal(issues.length, 101);
  assert.equal(issues[100]!.isPullRequest, true);
  assert.equal(issues[0]!.body, "");
  assert.ok(calls.every((c) => c.method === "GET" && c.url.startsWith("https://api.github.com/repos/o/r/issues?")));
});

test("writes go only to issue endpoints", async () => {
  const { fetchImpl, calls } = mockFetch((c) => json(c.url.endsWith("/labels") ? { message: "exists" } : raw(7), c.url.endsWith("/labels") ? 422 : 201));
  const sink = sinkFor(fetchImpl);
  await sink.ensureLabels(["rinavi-bot"]);
  assert.equal(await sink.createIssue({ title: "t", body: "b", labels: ["x"] }), 7);
  await sink.updateIssue(7, { state: "closed" });
  await sink.addComment(7, "c");
  assert.deepEqual(
    calls.map((c) => `${c.method} ${new URL(c.url).pathname}`),
    ["POST /repos/o/r/labels", "POST /repos/o/r/issues", "PATCH /repos/o/r/issues/7", "POST /repos/o/r/issues/7/comments"],
  );
});

test("failures are classified so a create is never blindly repeated", async () => {
  const cases: Array<[() => Response, string]> = [
    [() => json({}, 429, { "retry-after": "2" }), "rate_limited"],
    [() => json({}, 403, { "x-ratelimit-remaining": "0" }), "rate_limited"],
    [() => json({ message: "You have exceeded a secondary rate limit" }, 403), "rate_limited"],
    [() => json({}, 403), "rejected"],
    [() => json({}, 422), "rejected"],
    [() => json({}, 502), "unknown_outcome"],
    [() => { throw new Error("socket ghs_fixture"); }, "unknown_outcome"],
  ];
  for (const [respond, kind] of cases) {
    const { fetchImpl, calls } = mockFetch(respond);
    await assert.rejects(sinkFor(fetchImpl).createIssue({ title: "t", body: "b", labels: [] }), (error) => {
      assert.ok(error instanceof SinkError);
      assert.equal(error.kind, kind);
      assert.ok(!error.message.includes("ghs_"));
      return true;
    });
    assert.equal(calls.length, 1);
  }
});

test("reads a workflow run", async () => {
  const { fetchImpl, calls } = mockFetch(() =>
    json({ path: "p", event: "e", status: "s", conclusion: "c", head_branch: "main", head_sha: "h",
      repository: { full_name: "o/r" }, head_repository: { full_name: "o/r" }, created_at: "d" }),
  );
  const run = await createRunReader({ token: "ghs_x", repository: "o/r", fetchImpl }).getRun("5");
  assert.equal(run.headRepository, "o/r");
  assert.match(calls[0]!.url, /\/repos\/o\/r\/actions\/runs\/5$/);
});

test("reads one issue and every comment, each with a timeout", async () => {
  const signals: boolean[] = [];
  const { fetchImpl } = mockFetch((c) =>
    json(c.url.includes("/comments") ? [{ body: "x", user: { login: "b", type: "Bot" } }] : raw(7)),
  );
  const sink = sinkFor(async (url, init) => {
    signals.push(Boolean(init?.signal));
    return fetchImpl(url, init);
  });
  assert.equal((await sink.getIssue(7)).number, 7);
  assert.deepEqual(await sink.listComments(7), [{ body: "x", authorLogin: "b", authorType: "Bot" }]);
  assert.deepEqual(signals, [true, true]);
});
