// What a fix would do, worked out from the commit on main. It writes nothing.
// The issue only chooses which files to look at; it never supplies content.
import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Issue } from "../github/reader.ts";
import { link, quote } from "../intel/facts.ts";
import { BRANCH, headSha, type TeamContext } from "../team/context.ts";
import { fixLinks, type LinkFix } from "./links.ts";
import { type FileChange, type TreeEntry, validatePatch } from "./patch.ts";
import { type Category, CATEGORIES, isAllowedPath } from "./policy.ts";

export type FixContext = TeamContext;

export interface Plan {
  ok: true;
  id: string;
  repository: string;
  issue: number;
  category: Category;
  baseSha: string;
  finding: string;
  files: Array<FileChange & { changes: LinkFix["changes"] }>;
}
export type PlanResult = Plan | { ok: false; issue: number; reasons: string[] };

// check_doc_links.py output, or a path in backticks.
const NAMED = /^([A-Za-z0-9_./-]{1,200}\.md):[0-9]{1,6}: broken link|`([A-Za-z0-9_./-]{1,200}\.md)`/gm;
const MAX_NAMED = 20;
const MAX_FILE = 512 * 1024;

type Entry = TreeEntry & { sha: string };

const digest = (text: string) => createHash("sha256").update(text).digest("hex");

/** The file's bytes, only if they are exactly what the commit holds. */
function verified(checkout: string, entry: Entry): string | null {
  try {
    const parts = entry.path.split("/");
    let at = checkout;
    for (const [index, part] of parts.entries()) {
      at = join(at, part);
      const info = lstatSync(at);
      if (index < parts.length - 1 ? !info.isDirectory() : !info.isFile() || info.size > MAX_FILE) return null;
    }
    const bytes = readFileSync(at);
    const hash = createHash("sha1").update(`blob ${bytes.byteLength}\0`).update(bytes).digest("hex");
    const text = bytes.toString("utf8");
    return hash === entry.sha && Buffer.from(text).equals(bytes) ? text : null;
  } catch {
    return null;
  }
}

function categoryFor(ctx: FixContext, issue: Issue): Category | undefined {
  return ctx.config.remediation.categories
    .map((id) => CATEGORIES[id]!)
    .find((category) => category.sourceLabels.some((label) => issue.labels.includes(label)));
}

function patchFiles(ctx: FixContext, category: Category, named: string[], tree: Entry[]) {
  const reasons: string[] = [];
  const files: Plan["files"] = [];
  const paths = tree.map((e) => e.path);
  const opaque = tree.filter((e) => e.mode === "120000" || e.mode === "160000").map((e) => e.path);
  for (const path of named) {
    const entry = tree.find((e) => e.path === path)!;
    if (!isAllowedPath(path, category, ctx.config.protectedPaths)) {
      reasons.push(`${path}: path is not allowed for ${category.id}`);
      continue;
    }
    const before = entry.mode === "100644" ? verified(ctx.checkout, entry) : null;
    if (before === null) {
      reasons.push(`${path}: not a regular file that matches the commit`);
      continue;
    }
    const fix = fixLinks(path, before, paths, opaque);
    if (fix.unfixable.length) reasons.push(`${path}: a broken link cannot be repaired without guessing`);
    else if (fix.changes.length) files.push({ path, before, after: fix.after, changes: fix.changes });
  }
  if (!reasons.length && !files.length) reasons.push("no broken link was found in the named files");
  return { files, reasons };
}

export async function buildFixPlan(number: number, ctx: FixContext): Promise<PlanResult> {
  const refuse = (...reasons: string[]): PlanResult => ({ ok: false, issue: number, reasons });
  if (!ctx.config.remediation.enabled) return refuse("remediation is disabled in the config");
  let issue: Issue;
  let baseSha: string;
  let tree: Entry[];
  try {
    issue = await ctx.reader.getIssue(number);
    baseSha = await headSha(ctx);
    tree = await ctx.reader.listTree(baseSha);
  } catch {
    return refuse("the issue could not be read, or main could not be");
  }
  if (issue.isPullRequest) return refuse("that number is a pull request, not an issue");
  if (issue.state !== "open") return refuse("the issue is not open");
  const category = categoryFor(ctx, issue);
  if (!category) return refuse("the issue has no label of an approved category");
  if (ctx.checkoutSha !== baseSha) return refuse(`the checkout is stale: it is not the head of ${BRANCH}`);

  const mentioned = [...issue.body.slice(0, 20_000).matchAll(NAMED)].map((m) => m[1] ?? m[2]!);
  const named = [...new Set(mentioned)].filter((p) => tree.some((e) => e.path === p)).sort().slice(0, MAX_NAMED);
  if (!named.length) return refuse("the issue names no Markdown file that is on main");

  const { files, reasons } = patchFiles(ctx, category, named, tree);
  if (reasons.length) return refuse(...reasons);
  const invalid = validatePatch(files, category, ctx.config.protectedPaths, tree);
  if (invalid.length) return refuse(...invalid);

  // Anything that changes what would be written, or what allows it, changes this.
  const policy = [category, ctx.config.protectedPaths, ctx.config.remediation];
  const id = digest(JSON.stringify([ctx.repository, number, baseSha, policy, files])).slice(0, 16);
  const finding = digest(JSON.stringify([category.id, files.map((f) => [f.path, f.changes.map((c) => c.from)])]));
  return { ok: true, id, repository: ctx.repository, issue: number, category, baseSha, finding: finding.slice(0, 16), files };
}

export function changeLines(plan: Plan): string[] {
  return plan.files.flatMap((file) =>
    file.changes.map((c) => {
      const at = link(plan.repository, `blob/${plan.baseSha}/${file.path}`, "file").url;
      return `- ${quote(file.path)} line ${c.line}: ${quote(c.from)} → ${quote(c.to)} ([evidence](${at}?plain=1#L${c.line}))`;
    }),
  );
}

export function describePlan(plan: PlanResult): string {
  if (!plan.ok) {
    const why = plan.reasons.map((r) => `- ${quote(r, 300)}`);
    return [`# fix #${plan.issue}: refused`, "", ...why, "", "Nothing has been written.", ""].join("\n");
  }
  const issue = link(plan.repository, `issues/${plan.issue}`, `#${plan.issue}`);
  return [
    `# fix #${plan.issue}: plan`,
    "",
    `- Category: \`${plan.category.id}\`: ${plan.category.description}`,
    `- Source: [${issue.label}](${issue.url})`,
    `- Base commit: \`${plan.baseSha}\``,
    `- Required checks before any write: ${plan.category.requiredChecks.join(", ")}`,
    `- Limits: ${plan.category.maxFiles} files, ${plan.category.maxChangedLines} changed lines`,
    "",
    "## Affected paths and evidence",
    "",
    ...changeLines(plan),
    "",
    `Plan ID: \`${plan.id}\``,
    "",
    "Nothing has been written. A remediation owner can run the `RINAVI Bot remediation` workflow " +
      "with this issue number and plan ID to open a draft PR.",
    "",
  ].join("\n");
}
