import assert from "node:assert/strict";
import { test } from "node:test";
import { createRepositoryReader } from "../src/github/reader.ts";
import { REPO } from "./fixtures/intel.ts";

const mock = (replies: Response[]) => {
  const calls: string[] = [];
  const waits: number[] = [];
  const reader = createRepositoryReader({
    token: "placeholder",
    repository: REPO,
    sleep: async (ms) => void waits.push(ms),
    fetchImpl: async (url) => {
      calls.push(url);
      return replies.shift() ?? new Response("[]");
    },
  });
  return { reader, calls, waits };
};
const limited = (after: string) => new Response("{}", { status: 429, headers: { "retry-after": after } });

test("a short rate limit is waited out once, a long one is reported", async () => {
  const short = mock([limited("2"), new Response("[]")]);
  assert.deepEqual(await short.reader.listOpenPullRequests(), []);
  assert.deepEqual(short.waits, [2000]);
  const long = mock([limited("3600")]);
  await assert.rejects(long.reader.listOpenPullRequests(), /rate_limited/);
  assert.deepEqual(long.waits, []);
  const again = mock([limited("1"), limited("1")]);
  await assert.rejects(again.reader.listOpenPullRequests(), /rate_limited/);
  assert.equal(again.calls.length, 2);
});

test("issue lists leave out pull requests", async () => {
  const { reader } = mock([new Response(JSON.stringify([{ number: 1 }, { number: 2, pull_request: {} }]))]);
  assert.deepEqual((await reader.listIssues("open")).items.map((i) => i.number), [1]);
});

test("closed pull requests stop at the window", async () => {
  const page = Array.from({ length: 100 }, (_, i) => ({ number: i, updated_at: "2026-01-01T00:00:00Z" }));
  const { reader, calls } = mock([new Response(JSON.stringify(page))]);
  assert.equal((await reader.listClosedPulls("2026-12-28")).truncated, false);
  assert.equal(calls.length, 1);
});
