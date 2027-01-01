import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parse } from "yaml";

interface Workflow {
  on: Record<string, unknown>;
  permissions: Record<string, string>;
  concurrency: { group?: string };
  jobs: Record<string, { permissions?: unknown; steps: Step[] }>;
}
interface Step {
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
}

const load = (name: string) => {
  const text = readFileSync(new URL(`../../../.github/workflows/${name}`, import.meta.url), "utf8");
  return { text, yaml: parse(text) as Workflow };
};

for (const [name, trigger] of [
  ["rinavi-bot-commands.yml", "issue_comment"],
  ["rinavi-bot-reports.yml", "schedule"],
] as const) {
  test(`${name} is read-only and keeps comment text out of scripts`, () => {
    const { text, yaml } = load(name);
    assert.deepEqual(Object.keys(yaml.on), [trigger]);
    assert.doesNotMatch(text, /secrets\.|(?<![-\w])(issues|pull-requests|contents|actions): write|pull_request_target/);
    assert.ok(Object.values(yaml.permissions).every((v) => v === "read"));
    assert.ok(yaml.concurrency.group);
    for (const job of Object.values(yaml.jobs)) {
      assert.equal(job.permissions, undefined);
      for (const step of job.steps) {
        if (step.uses) assert.match(step.uses, /@[0-9a-f]{40}$/);
        if (step.run) assert.doesNotMatch(step.run, /\$\{\{|comment/i);
        if (step.uses?.startsWith("actions/checkout")) assert.equal(step.with?.["persist-credentials"], false);
      }
    }
  });
}
