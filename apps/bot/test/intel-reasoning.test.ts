import assert from "node:assert/strict";
import { test } from "node:test";
import { createMockReasoningProvider, explainReport } from "../src/ai/reasoning.ts";
import { buildPrSummary } from "../src/intel/summary.ts";
import { fakeReader, pr, REPO, world } from "./fixtures/intel.ts";

const report = () => buildPrSummary(fakeReader(world({ pulls: [pr(1, { body: "## Summary\n\ntoken=ghp_abcdefghij1234567890ABCD ok" })] })), REPO, 1);
const explain = async (reply: unknown, enabled = true) =>
  explainReport(await report(), createMockReasoningProvider(reply), enabled);

test("AI is off by default and the provider is not called", async () => {
  let called = 0;
  const result = await explainReport(await report(), { explain: async () => ++called }, false);
  assert.deepEqual(result, { status: "disabled" });
  assert.equal(called, 0);
});

test("the provider sees redacted, numbered facts and nothing else", async () => {
  let seen = "";
  await explainReport(await report(), { explain: async (c) => ((seen = JSON.stringify(c)), {}) }, true);
  assert.match(seen, /"id":"f1"/);
  assert.ok(!seen.includes("ghp_abc") && !seen.includes("https://"));
});

test("a claim that cites a fact is accepted", async () => {
  const result = await explain({ claims: [{ text: "This adds a thing.", facts: ["f1"] }] });
  assert.equal(result.status, "ok");
});

test("unsupported or malformed output is rejected whole", async () => {
  const bad: unknown[] = [
    null,
    "text",
    {},
    { claims: [] , extra: 1 },
    { claims: [{ text: "x", facts: [] }] },
    { claims: [{ text: "x", facts: ["f999"] }] },
    { claims: [{ text: "x", facts: ["f1"], url: "u" }] },
    { claims: [{ text: "Also changes auth/login.py", facts: ["f1"] }] },
    { claims: [{ text: "All checks passed successfully", facts: ["f1"] }] },
    { claims: [{ text: "Fixes #42", facts: ["f1"] }] },
    { claims: [{ text: "See http://evil.example", facts: ["f1"] }] },
    { claims: [{ text: "Introduced in deadbeef1", facts: ["f1"] }] },
  ];
  for (const reply of bad) assert.equal((await explain(reply)).status, "rejected", JSON.stringify(reply));
});

test("a provider error is contained", async () => {
  const result = await explainReport(await report(), { explain: async () => Promise.reject(new Error("x")) }, true);
  assert.equal(result.status, "rejected");
});
