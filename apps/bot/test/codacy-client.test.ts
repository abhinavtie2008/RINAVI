import assert from "node:assert/strict";
import { test } from "node:test";
import { CodacyError, createCodacyClient } from "../src/codacy/client.ts";

const token = "fixture-token-value";
const target = { provider: "gh", organization: "o", repository: "r" };

function harness(responses: Array<Response | Error>) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const waits: number[] = [];
  const api = createCodacyClient({
    token,
    target,
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), init: init ?? {} });
      const next = responses.shift() ?? new Response("{}", { status: 200 });
      if (next instanceof Error) throw next;
      return next;
    },
    sleep: async (ms) => void waits.push(ms),
  });
  return { api, calls, waits };
}

test("only the three read requests are made, with the token in a header", async () => {
  const { api, calls } = harness([]);
  await api.getRepository("main");
  await api.searchIssues("main", "c 1");
  await api.searchIgnoredIssues("main");
  const base = "https://api.codacy.com/api/v3/analysis/organizations/gh/o/repositories/r";
  assert.deepEqual(
    calls.map((c) => `${c.init.method} ${c.url}`),
    [
      `GET ${base}?branch=main`,
      `POST ${base}/issues/search?limit=100&cursor=c+1`,
      `POST ${base}/ignoredIssues/search?limit=100`,
    ],
  );
  for (const call of calls) {
    assert.equal((call.init.headers as Record<string, string>)["api-token"], token);
    assert.equal(call.init.redirect, "error");
    assert.ok(!call.url.includes(token));
  }
  assert.equal(calls[1]?.init.body, JSON.stringify({ branchName: "main" }));
});

test("rate limits are retried with a bounded wait", async () => {
  const limited = () => new Response("", { status: 503 });
  const ok = harness([new Response("", { status: 429, headers: { "retry-after": "2" } }), limited()]);
  await ok.api.getRepository("main");
  assert.equal(ok.calls.length, 3);
  assert.equal(ok.waits[0], 2000);

  const never = harness([limited(), limited(), limited(), limited(), limited()]);
  await assert.rejects(never.api.getRepository("main"), { kind: "rate_limited" });
  assert.equal(never.calls.length, 4);
  assert.ok(never.waits.every((ms) => ms <= 60_000));
});

test("errors never carry the token or a response body", async () => {
  for (const response of [
    new Response(`bad ${token}`, { status: 401 }),
    new Response(`not json ${token}`, { status: 200 }),
    new Error(`connect failed with ${token}`),
  ]) {
    await assert.rejects(harness([response]).api.getRepository("main"), (error: unknown) => {
      assert.ok(error instanceof CodacyError);
      assert.ok(!`${error.message} ${error.stack}`.includes(token));
      return true;
    });
  }
});
