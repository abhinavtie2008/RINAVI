// Regressions from the independent review of draft-PR remediation.
import assert from "node:assert/strict";
import { test } from "node:test";
import { BASELINE_PROTECTED_PATHS } from "../src/config/config.ts";
import { applyFix, checkFix } from "../src/remediation/apply.ts";
import { fixLinks } from "../src/remediation/links.ts";
import { validatePatch } from "../src/remediation/patch.ts";
import { buildFixPlan } from "../src/remediation/plan.ts";
import { CATEGORIES, isAllowedPath, isProtectedPath } from "../src/remediation/policy.ts";
import { FILES, fixContext, recordingSink, source } from "./fixtures/fix.ts";

const category = CATEGORIES["docs-broken-links"]!;

const request = async (over: Record<string, unknown> = {}) => {
  const ctx = fixContext();
  const plan = await buildFixPlan(12, ctx);
  assert.ok(plan.ok);
  const { sink, drafts } = recordingSink();
  const base = { issue: 12, planId: plan.id, actor: "octo", triggeringActor: "octo", attempt: "1", override: false };
  return { ctx, sink, drafts, request: { ...base, checksPassed: ["doc-links"], ...over } };
};

test("a re-run, by anyone, is refused", async () => {
  for (const over of [{ triggeringActor: "mallory" }, { attempt: "2" }]) {
    const t = await request(over);
    assert.equal((await applyFix(t.request, t.ctx, t.sink)).code, 2);
    assert.equal(t.drafts.length, 0);
  }
});

test("nothing is written unless the required checks passed", async () => {
  const t = await request({ checksPassed: [] });
  assert.match((await applyFix(t.request, t.ctx, t.sink)).message, /doc-links/);
  assert.equal(t.drafts.length, 0);
});

test("the pre-token check refuses what apply would refuse", async () => {
  const t = await request();
  assert.equal((await checkFix(t.request, t.ctx)).ok, true);
  for (const over of [{ actor: "mallory" }, { planId: "0".repeat(16) }, { attempt: "3" }]) {
    assert.equal((await checkFix({ ...t.request, ...over }, t.ctx)).ok, false);
  }
});

test("each outcome is recorded", async () => {
  const t = await request({ actor: "mallory" });
  assert.match((await applyFix(t.request, t.ctx, t.sink)).audit, /"outcome":"denied"/);
});

test("a retry after a half-finished write uses another branch", async () => {
  const t = await request({ runId: "77" });
  await applyFix(t.request, t.ctx, t.sink);
  assert.match(t.drafts[0]!.branch, /^rinavi-bot\/fix-12-[0-9a-f]{8}-77$/);
});

test("a pull request is not a source issue", async () => {
  const result = await buildFixPlan(12, fixContext({ issues: [source({ isPullRequest: true })] }));
  assert.match(result.ok ? "" : result.reasons.join(), /pull request/);
});

test("a link is only pointed at a regular document, and working or remote links stay", () => {
  const paths = ["docs/guide.md", "catalog/x/setup.md", "docs/link", "docs/other/setup.md"];
  assert.deepEqual(fixLinks("docs/guide.md", "[a](./setup.md)\n", paths.slice(0, 2)).unfixable, ["./setup.md"]);
  assert.deepEqual(fixLinks("docs/guide.md", "[a](./setup.md)\n", paths, ["docs/other/setup.md"]).changes, []);
  const through = fixLinks("docs/guide.md", "[a](link/setup.md)\n", paths, ["docs/link"]);
  assert.equal(through.after, "[a](link/setup.md)\n");
  for (const body of ["[a](HTTPS://x.example/setup.md)", "[a](//x.example/setup.md)", "[a](ftp://x/setup.md)"]) {
    assert.equal(fixLinks("docs/guide.md", body, paths).after, body);
  }
});

test("code blocks and odd line breaks are handled as the checker handles them", () => {
  const paths = ["docs/guide.md", "docs/other/setup.md"];
  const deep = `${" ".repeat(20)}\`\`\`\n[a](./setup.md)\n\`\`\`\n`;
  assert.equal(fixLinks("docs/guide.md", deep, paths).after, deep);
  assert.equal(fixLinks("docs/guide.md", "x\u2028[a](./setup.md)\n", paths).changes.length, 0);
});

test("allowed paths are case-sensitive, and a label repeating its target is fine", () => {
  assert.equal(isAllowedPath("Docs/x.md", category, []), false);
  assert.equal(isAllowedPath("docs/x.md", category, []), true);
  const file = { path: "docs/guide.md", before: "[./a.md](./a.md)\n", after: "[./a.md](b/a.md)\n" };
  assert.deepEqual(validatePatch([file], category, [], [{ path: "docs/guide.md", mode: "100644" }]), []);
  assert.ok(Object.keys(FILES).length);
});

test("account, invitation and API client code is protected", () => {
  for (const path of [
    "apps/web/src/app/account/page.tsx",
    "apps/web/src/lib/account.ts",
    "apps/web/src/app/invite/page.tsx",
    "apps/web/src/lib/api.ts",
    "scripts/pilot_invite.py",
    "scripts/scan_restricted_values.py",
  ]) {
    assert.equal(isProtectedPath(path, BASELINE_PROTECTED_PATHS), true, path);
  }
});
