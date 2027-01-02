// The finished feature must be unable to merge, deploy or alter gates.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { parse } from "yaml";
import { createPrSink } from "../src/github/pr-sink.ts";
import { REPO, sha } from "./fixtures/intel.ts";

const request = {
  branch: "rinavi-bot/fix-12-abcdef12",
  baseSha: sha("a"),
  files: [{ path: "docs/guide.md", content: "x\n" }],
  commitMessage: "m",
  title: "t",
  body: "b",
  protectedPaths: ["docs/compliance/**"],
};

function sinkWith(status = 201) {
  const calls: Array<{ method: string; path: string; body: Record<string, unknown> }> = [];
  const sink = createPrSink({
    token: "placeholder",
    repository: REPO,
    fetchImpl: async (url, init) => {
      const path = new URL(url).pathname.replace(`/repos/${REPO}`, "");
      calls.push({ method: init?.method ?? "GET", path, body: init?.body ? JSON.parse(String(init.body)) : {} });
      const body = path.startsWith("/git/commits/") ? { tree: { sha: sha("c") } } : { sha: sha("d"), number: 5, html_url: "u" };
      return new Response(JSON.stringify(body), { status: status, headers: { "content-type": "application/json" } });
    },
  });
  return { sink, calls };
}

test("the only writes are a blob, tree, commit, new branch and draft PR", async () => {
  const { sink, calls } = sinkWith();
  await sink.openDraft(request);
  assert.deepEqual(
    calls.map((c) => `${c.method} ${c.path}`),
    [
      `GET /git/commits/${sha("a")}`,
      "POST /git/blobs",
      "POST /git/trees",
      "POST /git/commits",
      "POST /git/refs",
      "POST /pulls",
    ],
  );
  assert.equal(calls[4]!.body["ref"], `refs/heads/${request.branch}`);
  assert.equal(calls[5]!.body["draft"], true);
  assert.equal(calls[5]!.body["base"], "main");
});

test("other branches and protected files never reach GitHub", async () => {
  for (const over of [
    { branch: "main" },
    { branch: "feat/x" },
    { files: [{ path: "docs/compliance/a.md", content: "x" }] },
    { files: [{ path: ".github/workflows/ci.yml", content: "x" }] },
    { files: [] },
  ]) {
    const { sink, calls } = sinkWith();
    await assert.rejects(sink.openDraft({ ...request, ...over, protectedPaths: [".github/**", "docs/compliance/**"] }));
    assert.equal(calls.length, 0);
  }
});

test("a refused permission is reported, not retried another way", async () => {
  const { sink, calls } = sinkWith(403);
  await assert.rejects(sink.openDraft(request), /rejected/);
  assert.equal(calls.length, 1);
});

test("nothing in the Bot can merge, approve, ready, deploy or delete", () => {
  const src = new URL("../src/", import.meta.url);
  const files = readdirSync(src, { recursive: true }).map(String).filter((f) => f.endsWith(".ts"));
  for (const file of files) {
    const text = readFileSync(new URL(file, src), "utf8");
    assert.doesNotMatch(
      text,
      /\/merge\b|\/merges\b|enablePullRequestAutoMerge|mergePullRequest|markPullRequestReadyForReview|\/reviews["'`], \{|\/deployments|\/releases|"(PUT|DELETE) /,
      file,
    );
  }
});

test("the remediation workflow is manual, gated and asks for two permissions", () => {
  const text = readFileSync(new URL("../../../.github/workflows/rinavi-bot-remediation.yml", import.meta.url), "utf8");
  const yaml = parse(text) as {
    on: Record<string, unknown>;
    permissions: Record<string, string>;
    jobs: Record<string, { if: string; environment: string; steps: Array<{ uses?: string; run?: string; with?: Record<string, string> }> }>;
  };
  assert.deepEqual(Object.keys(yaml.on), ["workflow_dispatch"]);
  assert.ok(Object.values(yaml.permissions).every((v) => v === "read"));
  const job = yaml.jobs["open-draft"]!;
  assert.equal(job.if, "github.ref == 'refs/heads/main'");
  assert.equal(job.environment, "rinavi-bot-remediation");
  const at = job.steps.findIndex((s) => s.uses?.startsWith("actions/create-github-app-token@"));
  const checked = job.steps.findIndex((s) => s.run?.includes("check_doc_links.py"));
  assert.ok(checked >= 0 && checked < at, "checks run before a token exists");
  const permissions = Object.keys(job.steps[at]!.with!).filter((k) => k.startsWith("permission-")).sort();
  assert.deepEqual(permissions, ["permission-contents", "permission-pull-requests"]);
  for (const step of job.steps) {
    if (step.uses) assert.match(step.uses, /@[0-9a-f]{40}$/);
    if (step.run) assert.doesNotMatch(step.run, /\$\{\{/);
  }
});
