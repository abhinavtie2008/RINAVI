// A synthetic repository with one moved document and an issue about it. Every
// GitHub write goes to a recording fake.
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { DraftRequest, PrSink } from "../../src/github/pr-sink.ts";
import type { PullRequest } from "../../src/github/reader.ts";
import type { FixContext } from "../../src/remediation/plan.ts";
import { context, issue, reader } from "./team.ts";
import { sha } from "./intel.ts";
import { HEAD } from "./signals.ts";

export const ENABLED = [
  "allowed_users: [octo]",
  "write_commands: { enabled: true }",
  "remediation: { enabled: true, categories: [docs-broken-links], owners: [octo] }",
  "sync: { bot_login: 'rinavi[bot]' }",
].join("\n");

export const FILES: Record<string, string> = {
  "README.md": "# Demo\n",
  "docs/guide.md": "See [setup](./setup.md#run) first.\n",
  "docs/development/setup.md": "# Setup\n",
};

export const blob = (body: string) =>
  createHash("sha1").update(`blob ${Buffer.byteLength(body)}\0${body}`).digest("hex");

export function checkoutOf(files: Record<string, string>) {
  const checkout = mkdtempSync(join(tmpdir(), "fix-"));
  const tree = Object.entries(files).map(([path, body]) => {
    mkdirSync(dirname(join(checkout, path)), { recursive: true });
    writeFileSync(join(checkout, path), body);
    return { path, sha: blob(body), mode: "100644" };
  });
  return { checkout, tree };
}

export const source = (over: Parameters<typeof issue>[1] = {}) =>
  issue(12, { labels: ["rinavi-fix:doc-links"], body: "docs/guide.md:1: broken link -> ./setup.md#run", ...over });

export interface FixWorld {
  files?: Record<string, string>;
  issues?: ReturnType<typeof issue>[];
  pulls?: PullRequest[];
  yaml?: string;
  modes?: Record<string, string>;
  head?: string;
}

export function fixContext(world: FixWorld = {}): FixContext {
  const { checkout, tree } = checkoutOf(world.files ?? FILES);
  const entries = tree.map((e) => ({ ...e, mode: world.modes?.[e.path] ?? e.mode }));
  const fake = { ...reader({ issues: world.issues ?? [source()] }, { pulls: world.pulls ?? [] }), listTree: async () => entries };
  return context({ checkout, reader: fake, checkoutSha: world.head ?? HEAD }, world.yaml ?? ENABLED);
}

export function recordingSink(fail?: Error) {
  const drafts: DraftRequest[] = [];
  const sink: PrSink = {
    async openDraft(request) {
      if (fail) throw fail;
      drafts.push(request);
      return { number: 500, url: "https://github.com/fixture-owner/synthetic-repo/pull/500" };
    },
  };
  return { sink, drafts };
}

export const OTHER = sha("f");
