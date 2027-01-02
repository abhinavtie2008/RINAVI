import assert from "node:assert/strict";
import { test } from "node:test";
import { fingerprintFinding } from "../src/findings/fingerprint.ts";
import { buildEvidence } from "../src/evidence/evidence.ts";

const base = { source: "fixture", ruleId: "R1", path: "src/a.ts", anchor: "const x = 1;" };

test("the fingerprint is stable and versioned", () => {
  assert.match(fingerprintFinding(base), /^v1:[0-9a-f]{64}$/);
  assert.equal(fingerprintFinding(base), fingerprintFinding({ ...base }));
});

test("whitespace and path separators do not change it", () => {
  assert.equal(
    fingerprintFinding(base),
    fingerprintFinding({ ...base, path: "./src\\a.ts", anchor: "  const   x = 1;\n" }),
  );
});

test("identity fields change it and cannot be shifted between each other", () => {
  for (const change of [{ source: "other" }, { ruleId: "R2" }, { path: "src/b.ts" }, { anchor: "y" }]) {
    assert.notEqual(fingerprintFinding(base), fingerprintFinding({ ...base, ...change }));
  }
  assert.notEqual(
    fingerprintFinding({ ...base, source: "a b", ruleId: "c" }),
    fingerprintFinding({ ...base, source: "a", ruleId: "b c" }),
  );
});

test("evidence pins a full SHA and a line range", () => {
  const sha = "a".repeat(40);
  const ref = buildEvidence({ repository: "o/r", commitSha: sha, path: "src/a b.ts", startLine: 2, endLine: 4 });
  assert.equal(ref.url, `https://github.com/o/r/blob/${sha}/src/a%20b.ts#L2-L4`);
  const bad = { repository: "o/r", commitSha: sha, path: "a.ts", startLine: 1, endLine: 1 };
  for (const change of [
    { commitSha: "main" },
    { path: "../a.ts" },
    { path: "/a.ts" },
    { repository: "o/r/x" },
    { startLine: 0 },
    { endLine: 0 },
  ]) {
    assert.throws(() => buildEvidence({ ...bad, ...change }));
  }
});
