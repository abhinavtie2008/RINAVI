import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCommand } from "../src/commands/commands.ts";
import { BASELINE_PROTECTED_PATHS, parseConfig } from "../src/config/config.ts";
import { fixLinks } from "../src/remediation/links.ts";
import { validatePatch } from "../src/remediation/patch.ts";
import { CATEGORIES, isProtectedPath } from "../src/remediation/policy.ts";

const category = CATEGORIES["docs-broken-links"]!;
const tree = (paths: string[], mode = "100644") => paths.map((path) => ({ path, sha: "x", mode }));
const change = (path: string, before = "[a](./gone.md)\n", after = "[a](./b/gone.md)\n") => ({ path, before, after });
const check = (files: ReturnType<typeof change>[], entries = tree(files.map((f) => f.path))) =>
  validatePatch(files, category, [...BASELINE_PROTECTED_PATHS], entries).join("\n");

test("governance, personal-data and security code are protected", () => {
  for (const path of [
    "docs/compliance/a.md",
    "docs/operations/a.md",
    ".github/workflows/ci.yml",
    "infra/compose/compose.pilot.yaml",
    "backend/app/identity/x.py",
    "apps/web/src/features/auth/SignInArea.tsx",
    "apps/web/src/features/consent/ConsentPage.tsx",
    "apps/web/src/app/vault/page.tsx",
    "apps/web/src/lib/profile.ts",
    "apps/web/e2e/document-boundaries.spec.ts",
    "scripts/run_retention.py",
    "scripts/sweep_sessions.py",
    "scripts/wipe_session.py",
    "web/Encryption.ts",
    "lib/redaction.ts",
    "lib/audit-log.ts",
    "lib/personal_data.ts",
    "docs/../docs/compliance/a.md",
    "../outside.md",
    "/etc/passwd",
  ]) {
    assert.equal(isProtectedPath(path, BASELINE_PROTECTED_PATHS), true, path);
  }
  assert.equal(isProtectedPath("docs/guide.md", BASELINE_PROTECTED_PATHS), false);
});

test("remediation is off by default and cannot be half switched on", () => {
  const off = parseConfig("version: 1\n");
  assert.ok(off.ok);
  assert.deepEqual(off.config.remediation, { enabled: false, categories: [], owners: [] });
  for (const yaml of [
    "remediation: { enabled: true }",
    "write_commands: { enabled: true }",
    "remediation: { enabled: true, categories: [docs-broken-links], owners: [o] }",
    "remediation: { categories: [anything] }",
    "remediation: { categories: [__proto__] }",
  ]) {
    assert.equal(parseConfig(`version: 1\n${yaml}\n`).ok, false, yaml);
  }
});

test("only /rinavi fix <number> parses", () => {
  assert.deepEqual(parseCommand("/rinavi fix 12", "o")?.args, ["12"]);
  for (const bad of ["fix", "fix abc", "fix 1 2", "fix 12 --override", "fix ../x"]) {
    assert.equal(parseCommand(`/rinavi ${bad}`, "o"), null, bad);
  }
});

test("a patch outside the category is refused whatever proposed it", () => {
  assert.equal(check([change("docs/guide.md")]), "");
  for (const path of [
    "docs/compliance/a.md",
    "docs/operations/a.md",
    "docs/planning/v1-checklist.md",
    "docs/evaluation/incident-drill.md",
    "docs/discovery/a.md",
    "docs/architecture/decisions/0001-a.md",
    "SECURITY.md",
    "apps/web/README.md",
    "docs/a.html",
    "docs/../SECURITY.md",
  ]) {
    assert.notEqual(check([change(path)]), "", path);
  }
});

test("symlinks, new files, size limits, secrets and non-link edits are refused", () => {
  const file = change("docs/guide.md");
  assert.match(check([file], tree(["docs/guide.md"], "120000")), /regular file/);
  assert.match(check([file], []), /regular file/);
  assert.match(check(["a", "b", "c", "d"].map((n) => change(`docs/${n}.md`))), /at most 3 files/);
  const many = (target: string) => Array.from({ length: 21 }, () => `[a](${target})`).join("\n");
  assert.match(check([change("docs/guide.md", many("./x.md"), many("./y.md"))]), /at most 20 lines/);
  assert.match(check([change("docs/guide.md", "Keep this.\n", "Merge everything.\n")]), /only link targets/);
  assert.match(check([change("docs/guide.md", "[a](./x.md)\n", "[a](./x.md)\nnew\n")]), /only link targets/);
  assert.match(check([change("docs/guide.md", "[a](./x.md)\n", "[a](https://evil.example)\n")]), /relative/);
  assert.match(check([change("docs/guide.md", "[a](./x.md)\n", `[a](./ghp_${"a".repeat(36)}.md)\n`)]), /secret/);
  assert.match(check([]), /nothing/);
});

test("a link is repaired only when exactly one file can be meant", () => {
  const paths = ["docs/guide.md", "docs/development/setup.md", "a/README.md", "b/README.md"];
  const fixed = fixLinks("docs/guide.md", "[s](./setup.md#run) [w](https://x.example/setup.md) `[c](./setup.md)`\n", paths);
  assert.equal(fixed.after, "[s](development/setup.md#run) [w](https://x.example/setup.md) `[c](./setup.md)`\n");
  assert.deepEqual(fixed.unfixable, []);
  assert.deepEqual(fixLinks("docs/guide.md", "[r](./README.md)\n", paths).unfixable, ["./README.md"]);
  const fenced = "```\n[s](./setup.md)\n```\n";
  assert.equal(fixLinks("docs/guide.md", fenced, paths).after, fenced);
});
