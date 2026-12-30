import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parse } from "yaml";

const load = (name: string) => {
  const text = readFileSync(new URL(`../../../.github/workflows/${name}`, import.meta.url), "utf8");
  return { text, doc: parse(text) };
};
type Step = { uses?: string; run?: string; with?: Record<string, unknown> };
const steps = (doc: { jobs: Record<string, { steps: Step[] }> }): Step[] =>
  Object.values(doc.jobs).flatMap((job) => job.steps);

test("both Bot workflows are manual, pinned and never interpolate inputs into shell", () => {
  for (const name of ["rinavi-bot-codacy-dry-run.yml", "rinavi-bot-codacy-sync.yml"]) {
    const { doc } = load(name);
    assert.deepEqual(Object.keys(doc.on), ["workflow_dispatch"]);
    assert.deepEqual(doc.permissions, { contents: "read" });
    for (const step of steps(doc)) {
      if (step.uses) assert.match(step.uses, /@[0-9a-f]{40}$/, step.uses);
      if (step.run) assert.doesNotMatch(step.run, /\$\{\{/, step.run);
    }
  }
});

test("only the apply job can write, and only issues", () => {
  const { doc, text } = load("rinavi-bot-codacy-sync.yml");
  assert.deepEqual(doc.jobs.apply.permissions, { contents: "read", actions: "read" });
  assert.equal(doc.jobs.apply.environment, "rinavi-bot-issue-sync");
  assert.equal(doc.concurrency["cancel-in-progress"], false);
  assert.equal(doc.on.workflow_dispatch.inputs.report_id.required, true);
  const token = steps(doc).find((s) => s.uses?.startsWith("actions/create-github-app-token@"));
  const granted = Object.keys(token?.with ?? {}).filter((k) => k.startsWith("permission-"));
  assert.deepEqual(granted, ["permission-issues"]);
  assert.ok(!("owner" in (token?.with ?? {})) && !("repositories" in (token?.with ?? {})));
  assert.doesNotMatch(text, /PERSONAL|_PAT\b|contents: write|pull-requests: write|(?<![-\w])issues: write/);
  const { doc: dry } = load("rinavi-bot-codacy-dry-run.yml");
  assert.deepEqual(dry.jobs["dry-run"].permissions, { contents: "read", issues: "read" });
});
