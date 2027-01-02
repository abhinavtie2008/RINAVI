import assert from "node:assert/strict";
import { test } from "node:test";
import { applyFix } from "../src/remediation/apply.ts";
import { buildFixPlan, describePlan } from "../src/remediation/plan.ts";
import { SinkError } from "../src/github/issue-sink.ts";
import { handleEvent } from "../src/team/event.ts";
import { ENABLED, FILES, fixContext, OTHER, recordingSink, source, type FixWorld } from "./fixtures/fix.ts";
import { pr, REPO } from "./fixtures/intel.ts";

const plan = async (world: FixWorld = {}) => buildFixPlan(12, fixContext(world));
const refused = async (world: FixWorld, why: RegExp) => {
  const result = await plan(world);
  assert.equal(result.ok, false);
  assert.match(result.ok ? "" : result.reasons.join("\n"), why);
};
const apply = async (world: FixWorld, over: { planId?: string; actor?: string; override?: boolean; fail?: Error } = {}) => {
  const ctx = fixContext(world);
  const first = await buildFixPlan(12, ctx);
  const { sink, drafts } = recordingSink(over.fail);
  const result = await applyFix(
    { issue: 12, planId: over.planId ?? (first.ok ? first.id : "none"), actor: over.actor ?? "octo", override: over.override ?? false, triggeringActor: over.actor ?? "octo", attempt: "1", checksPassed: ["doc-links"] },
    ctx,
    sink,
  );
  return { result, drafts };
};

test("the plan shows category, finding, paths, evidence and checks, and writes nothing", async () => {
  const result = await plan();
  assert.ok(result.ok);
  const text = describePlan(result);
  for (const part of [/docs-broken-links/, /issues\/12/, /docs\/guide\.md/, /development\/setup\.md/, /doc-links/, /Plan ID/]) {
    assert.match(text, part);
  }
  assert.match(text, /Nothing has been written/);
});

test("disabled, unapproved or unevidenced requests are refused", async () => {
  await refused({ yaml: "allowed_users: [octo]" }, /disabled/);
  await refused({ issues: [] }, /issue could not be read|not found/);
  await refused({ issues: [source({ labels: [] })] }, /label/);
  await refused({ issues: [source({ state: "closed" })] }, /open/);
  await refused({ issues: [source({ author: "rinavi[bot]", body: "no files here" })] }, /names no/);
  await refused({ issues: [source({ body: "`docs/nope.md`" })] }, /names no/);
  await refused({ files: { ...FILES, "docs/guide.md": "All [fine](development/setup.md).\n" } }, /no broken link/);
  await refused({ files: { "docs/guide.md": "[x](./nowhere.md)\n" } }, /cannot be repaired/);
  await refused({ head: OTHER }, /stale|not the head/);
  await refused({ modes: { "docs/guide.md": "120000" } }, /regular file/);
  await refused(
    {
      files: { "docs/compliance/a.md": "[s](./setup.md)\n", "docs/setup.md": "x\n" },
      issues: [source({ body: "`docs/compliance/a.md`" })],
    },
    /not allowed/,
  );
});

test("an approved plan opens one draft PR with everything a reviewer needs", async () => {
  const { result, drafts } = await apply({});
  assert.equal(result.code, 0, result.message);
  assert.equal(drafts.length, 1);
  const draft = drafts[0]!;
  assert.match(draft.branch, /^rinavi-bot\/fix-12-[0-9a-f]{8}$/);
  assert.equal(draft.baseSha, "a".repeat(40));
  assert.deepEqual(draft.files.map((f) => f.path), ["docs/guide.md"]);
  for (const part of [
    /#12/, /[Rr]ationale/, /Files changed/, /Evidence/, /No AI/, /doc-links.*passed/, /Not run/, /Risk/, /[Rr]evert/,
    /<!-- rinavi-bot:fix issue=12 /,
  ]) {
    assert.match(draft.body, part);
  }
  assert.doesNotMatch(`${draft.title}\n${draft.body}\n${draft.commitMessage}`, /\b(closes|fixes|resolves) #/i);
});

test("unauthorised actors, other plans and permission failures write nothing", async () => {
  for (const over of [{ actor: "mallory" }, { actor: "rinavi[bot]" }, { planId: "0".repeat(16) }]) {
    const { result, drafts } = await apply({}, over);
    assert.notEqual(result.code, 0);
    assert.equal(drafts.length, 0);
  }
  const notOwner = ENABLED.replace("owners: [octo]", "owners: [boss]");
  assert.equal((await apply({ yaml: notOwner })).drafts.length, 0);
  const denied = await apply({}, { fail: new SinkError("rejected") });
  assert.equal(denied.result.code, 5);
  assert.match(denied.result.message, /permission/);
});

test("a changed policy changes the plan ID", async () => {
  const first = await plan();
  const second = await plan({ yaml: `${ENABLED}\nprotected_paths: ['catalog/**']` });
  assert.ok(first.ok && second.ok);
  assert.notEqual(first.id, second.id);
});

test("a repeat stops at the existing PR unless an owner overrides", async () => {
  const existing = pr(77, { author: "rinavi[bot]", body: "x\n<!-- rinavi-bot:fix issue=12 finding=abc -->", headRef: "rinavi-bot/fix-12-old" });
  const again = await apply({ pulls: [existing] });
  assert.equal(again.drafts.length, 0);
  assert.match(again.result.message, /#77/);
  assert.equal((await apply({ pulls: [existing] }, { override: true })).drafts.length, 1);
  // A forged marker from someone else does not block.
  assert.equal((await apply({ pulls: [{ ...existing, author: "mallory" }] })).drafts.length, 1);
});

test("a comment only ever shows the plan", async () => {
  const ctx = fixContext();
  const event = {
    action: "created",
    comment: { id: 9, body: "/rinavi fix 12", user: { login: "octo", type: "User" } },
    repository: { full_name: REPO },
  };
  const result = await handleEvent(event, { ...ctx, publicOutput: true });
  assert.equal(result.outcome, "answered");
  assert.match(result.markdown!, /Nothing has been written/);
});
