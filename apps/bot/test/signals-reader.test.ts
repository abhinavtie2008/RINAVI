import assert from "node:assert/strict";
import { test } from "node:test";
import { createRepositoryReader } from "../src/github/reader.ts";
import { REPO, sha } from "./fixtures/intel.ts";

function mock(reply: (url: URL) => Response) {
  const calls: Array<{ url: URL; method: string }> = [];
  const reader = createRepositoryReader({
    token: "placeholder",
    repository: REPO,
    fetchImpl: async (url, init) => {
      calls.push({ url: new URL(url), method: init?.method ?? "GET" });
      return reply(new URL(url));
    },
  });
  return { reader, calls };
}
const json = (body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { headers });

test("alert lists follow the next link and only read", async () => {
  const next = `https://api.github.com/repos/${REPO}/dependabot/alerts?after=abc`;
  const { reader, calls } = mock((url) =>
    url.searchParams.has("after")
      ? json([{ number: 2, state: "open", security_advisory: { severity: "low", ghsa_id: "GHSA-a" } }])
      : json([{ number: 1, state: "open" }], { link: `<${next}>; rel="next"` }),
  );
  const result = await reader.listDependabotAlerts();
  assert.deepEqual(result.items.map((a) => a.number), [1, 2]);
  assert.equal(result.truncated, false);
  assert.ok(calls.every((c) => c.method === "GET"));
});

test("a next link to another host is not followed", async () => {
  const { reader, calls } = mock(() => json([], { link: '<https://evil.example/x>; rel="next"' }));
  assert.equal((await reader.listCodeAlerts("main")).truncated, true);
  assert.equal(calls.length, 1);
});

test("a commit that does not exist is false, not an error", async () => {
  for (const status of [404, 422]) {
    const { reader } = mock(() => new Response("{}", { status }));
    assert.equal(await reader.commitExists(sha("b")), false);
  }
  const { reader } = mock(() => new Response("{}", { status: 500 }));
  await assert.rejects(reader.commitExists(sha("b")));
});
