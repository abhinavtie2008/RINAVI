import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parse } from "yaml";

const NAMES = ["rinavi-bot-pr-intelligence.yml", "rinavi-bot-ci-diagnosis.yml"];
type Step = { uses?: string; run?: string; with?: Record<string, unknown> };

test("the analysis workflows are read-only, secret-free, pinned and run trusted code", () => {
  for (const name of NAMES) {
    const text = readFileSync(new URL(`../../../.github/workflows/${name}`, import.meta.url), "utf8");
    const doc = parse(text) as {
      on: Record<string, unknown>;
      permissions: Record<string, string>;
      jobs: Record<string, { permissions?: unknown; steps: Step[] }>;
    };
    assert.ok(!("pull_request_target" in doc.on), name);
    assert.doesNotMatch(text, /secrets\.|: write/, name);
    assert.ok(Object.values(doc.permissions).every((p) => p === "read"), name);
    for (const job of Object.values(doc.jobs)) {
      assert.equal(job.permissions, undefined);
      for (const step of job.steps) {
        if (step.uses) assert.match(step.uses, /@[0-9a-f]{40}$/, step.uses);
        if (step.run) assert.doesNotMatch(step.run, /\$\{\{/, step.run);
        if (step.uses?.startsWith("actions/checkout@")) {
          assert.equal(step.with?.["persist-credentials"], false);
          assert.doesNotMatch(String(step.with?.["ref"] ?? ""), /head/, name);
        }
      }
    }
  }
});

test("they are triggered by PR events and completed CI runs", () => {
  const on = (name: string) => parse(readFileSync(new URL(`../../../.github/workflows/${name}`, import.meta.url), "utf8")).on;
  assert.deepEqual(Object.keys(on(NAMES[0]!)), ["pull_request"]);
  assert.deepEqual(on(NAMES[1]!).workflow_run.types, ["completed"]);
});
