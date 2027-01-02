import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { buildGraph, readVerifiedFiles } from "../src/intel/graph.ts";

const at = "c".repeat(40);
const files = [
  { path: "apps/bot/src/a.ts", content: 'import { b } from "./b.ts";\n' },
  { path: "apps/bot/src/b.ts", content: "export const b = 1;\n" },
  { path: "apps/bot/test/a.test.ts", content: '\nimport "../src/a.ts";\n' },
  { path: "backend/app/services/drafts.py", content: "X = 1\n" },
  { path: "backend/tests/test_drafts.py", content: "from app.services.drafts import X\n" },
  { path: "backend/app/api/d.py", content: "from app.services import drafts\n" },
  { path: "docs/a.md", content: "See [drafts](../backend/app/services/drafts.py#L1) and [x](http://example.com).\n" },
];

test("relations are typed and carry the exact commit and line", () => {
  const graph = buildGraph("o/r", at, files);
  const has = (kind: string, from: string, to: string) =>
    graph.relations.some((r) => r.kind === kind && r.fromId === `file:${from}` && r.toId === `file:${to}`);
  assert.ok(has("imports", "apps/bot/src/a.ts", "apps/bot/src/b.ts"));
  assert.ok(has("tests", "apps/bot/test/a.test.ts", "apps/bot/src/a.ts"));
  assert.ok(has("tests", "backend/tests/test_drafts.py", "backend/app/services/drafts.py"));
  assert.ok(has("imports", "backend/app/api/d.py", "backend/app/services/drafts.py"));
  assert.ok(has("documents", "docs/a.md", "backend/app/services/drafts.py"));
  assert.ok(graph.relations.some((r) => r.kind === "contains"));
  for (const relation of graph.relations) {
    assert.equal(relation.evidence[0]!.commitSha, at);
    assert.match(relation.evidence[0]!.url, new RegExp(`/blob/${at}/`));
  }
  assert.equal(graph.relations.find((r) => r.kind === "tests")!.evidence[0]!.startLine, 2);
});

test("only files whose content matches the commit are used", () => {
  const dir = mkdtempSync(join(tmpdir(), "graph-"));
  const blob = (s: string) => createHash("sha1").update(`blob ${Buffer.byteLength(s)}\0${s}`).digest("hex");
  for (const [path, content] of [["a/x.ts", "one\n"], ["a/y.ts", "changed\n"]] as const) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  const tree = [{ path: "a/x.ts", sha: blob("one\n") }, { path: "a/y.ts", sha: blob("two\n") }, { path: "../escape.ts", sha: blob("") }];
  const result = readVerifiedFiles(dir, tree);
  assert.deepEqual(result.files.map((f) => f.path), ["a/x.ts"]);
  assert.equal(result.excluded, 2);
});
