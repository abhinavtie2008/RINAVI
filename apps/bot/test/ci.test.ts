import assert from "node:assert/strict";
import { test } from "node:test";
import { normaliseCheck, summariseRequired } from "../src/findings/ci.ts";
import { priorityFor } from "../src/findings/priority.ts";

test("only a completed success is success", () => {
  assert.equal(normaliseCheck({ status: "completed", conclusion: "success" }), "success");
});

test("every other status is mapped without becoming success", () => {
  const cases: Array<[string | null | undefined, string | null | undefined, string]> = [
    ["completed", "failure", "failure"],
    ["completed", "timed_out", "failure"],
    ["completed", "startup_failure", "failure"],
    ["completed", "cancelled", "cancelled"],
    ["completed", "skipped", "skipped"],
    ["completed", "action_required", "blocked"],
    ["completed", "stale", "not_run"],
    ["completed", "neutral", "unknown"],
    ["completed", null, "unknown"],
    ["completed", "something_new", "unknown"],
    ["waiting", null, "blocked"],
    ["queued", null, "queued"],
    ["in_progress", "success", "in_progress"],
    ["requested", null, "queued"],
    ["pending", null, "queued"],
    [undefined, "success", "unknown"],
    ["constructor", "toString", "unknown"],
  ];
  for (const [status, conclusion, expected] of cases) {
    assert.equal(normaliseCheck({ status, conclusion }), expected, `${status}/${conclusion}`);
  }
});

test("a missing check is not_run", () => {
  assert.equal(normaliseCheck(undefined), "not_run");
});

test("a missing or skipped required check never passes", () => {
  const ok = { name: "web", state: "success" as const };
  assert.equal(summariseRequired(["web"], [ok]).allPassed, true);
  const missing = summariseRequired(["web", "backend"], [ok]);
  assert.equal(missing.allPassed, false);
  assert.equal(missing.checks.find((c) => c.name === "backend")?.state, "not_run");
  assert.equal(summariseRequired(["web"], [{ name: "web", state: "skipped" }]).allPassed, false);
  assert.equal(summariseRequired([], [ok]).allPassed, false);
});

test("duplicate check names keep the worst state whatever the order", () => {
  const runs = [
    { name: "web", state: "success" as const },
    { name: "web", state: "failure" as const },
  ];
  assert.equal(summariseRequired(["web"], runs).checks[0]?.state, "failure");
  assert.equal(summariseRequired(["web"], [...runs].reverse()).checks[0]?.state, "failure");
});

test("priority mapping is total and deterministic", () => {
  assert.deepEqual(
    (["critical", "high", "medium", "low", "info", "unknown"] as const).map(priorityFor),
    ["P0", "P1", "P2", "P3", "P3", "P1"],
  );
});
