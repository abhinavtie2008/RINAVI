import assert from "node:assert/strict";
import { test } from "node:test";
import { disabledAiProvider } from "../src/ai/provider.ts";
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

test("the AI provider is off", async () => {
  assert.deepEqual(await disabledAiProvider.explain({ findingFingerprint: "v1:x" }), { status: "disabled" });
});
