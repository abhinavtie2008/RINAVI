import assert from "node:assert/strict";
import { test } from "node:test";
import { authoriseCommand, parseCommand } from "../src/commands/commands.ts";
import { parseConfig } from "../src/config/config.ts";
import { isProtectedPath, evaluateProposal } from "../src/remediation/policy.ts";

const config = (users: string): ReturnType<typeof parseConfig> =>
  parseConfig(`version: 1\nallowed_users: ${users}\n`);

test("only an exact first-line command parses", () => {
  assert.deepEqual(parseCommand("/rinavi status", "octo"), { name: "status", actor: "octo", args: [] });
  for (const text of ["please /rinavi status", "hi\n/rinavi status", "/rinavi", "/rinavi merge", "/rinavi status; rm"]) {
    assert.equal(parseCommand(text, "octo"), null, text);
  }
});

test("authorisation denies by default and on invalid config", () => {
  const command = { name: "status" as const, actor: "Octo", args: [] };
  assert.equal(authoriseCommand(command, config("[]")).allowed, false);
  assert.equal(authoriseCommand(command, parseConfig("nope")).allowed, false);
  assert.equal(authoriseCommand(command, config("[someone]")).allowed, false);
  assert.equal(authoriseCommand(command, config("[octo]")).allowed, true);
});

test("protected paths match case-insensitively and reject traversal", () => {
  const patterns = [".github/**", "**/.env*", "LICENSE"];
  for (const path of [".github/workflows/ci.yml", ".GitHub/x", "a/b/.env.local", ".env", "LICENSE", "x/../LICENSE", "/abs"]) {
    assert.equal(isProtectedPath(path, patterns), true, path);
  }
  assert.equal(isProtectedPath("src/a.ts", patterns), false);
});

test("no remediation proposal is allowed in this phase", () => {
  const result = config("[octo]");
  assert.ok(result.ok);
  const decision = evaluateProposal(
    { findingFingerprint: "v1:x", summary: "s", paths: ["docs/compliance/a.md"], requiresHumanApproval: true },
    result.config,
  );
  assert.equal(decision.allowed, false);
  assert.match(decision.reasons.join(), /disabled/);
  assert.match(decision.reasons.join(), /docs\/compliance\/a\.md/);
});

test("control characters cannot slip past a protected pattern", () => {
  for (const path of ["backend/a\nb", "docs/compliance/x\r.md", "src/a\u0000b"]) {
    assert.equal(isProtectedPath(path, ["backend/**", "docs/compliance/**"]), true, JSON.stringify(path));
  }
});

test("glob matching keeps its meaning", () => {
  const cases: Array<[string, string, boolean]> = [
    ["backend/**", "backend/a/b.py", true],
    ["backend/**", "backend", false],
    ["backend/**", "src/backend/a", false],
    ["**/.env*", ".env", true],
    ["**/.env*", "a/b/.env.local", true],
    ["**/.env*", "a/x.env", false],
    ["*.md", "README.MD", true],
    ["*.md", "docs/a.md", false],
    ["a.b", "axb", false],
    ["**".repeat(40) + "z", "a".repeat(2000), false],
  ];
  for (const [pattern, path, expected] of cases) {
    assert.equal(isProtectedPath(path, [pattern]), expected, `${pattern} ${path.slice(0, 20)}`);
  }
});

test("read commands need exactly one number", () => {
  for (const name of ["pr-summary", "pr-dependencies", "ci-diagnose"]) {
    assert.deepEqual(parseCommand(`/rinavi ${name} 12`, "octo"), { name, actor: "octo", args: ["12"] });
    for (const bad of ["", " x", " 1 2", " -1", " 1;ls", " $(id)"]) {
      assert.equal(parseCommand(`/rinavi ${name}${bad}`, "octo"), null, name + bad);
    }
  }
  assert.equal(parseCommand("/rinavi status 1", "octo"), null);
});
