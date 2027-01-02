// Judges a proposed patch against a category. It trusts nothing about whatever
// proposed it.
import { redactText } from "../audit/redact.ts";
import { LINK } from "./links.ts";
import { type Category, isAllowedPath } from "./policy.ts";

export interface FileChange {
  path: string;
  before: string;
  after: string;
}
export interface TreeEntry {
  path: string;
  mode?: string;
}

const REGULAR = "100644";
// The target is the one after "](", even if the label repeats it.
const withoutTargets = (line: string): string =>
  line.replace(LINK, (link, target: string) => {
    const at = link.indexOf(target, link.indexOf("](") + 2);
    return link.slice(0, at) + link.slice(at + target.length);
  });

function changedLines(file: FileChange): { count: number; reasons: string[] } {
  const before = file.before.split("\n");
  const after = file.after.split("\n");
  const reasons: string[] = [];
  if (before.length !== after.length) return { count: 0, reasons: [`${file.path}: only link targets may change`] };
  let count = 0;
  for (const [index, line] of after.entries()) {
    const old = before[index]!;
    if (line === old) continue;
    count += 1;
    if (withoutTargets(line) !== withoutTargets(old)) reasons.push(`${file.path}: only link targets may change`);
    const targets = [...line.matchAll(LINK)].map((m) => m[1]!).filter((t) => !old.includes(t));
    if (targets.some((t) => t.startsWith("/") || /^[a-z][a-z0-9+.-]*:/i.test(t))) {
      reasons.push(`${file.path}: a new link target must be relative`);
    }
    if (redactText(line, {}) !== line && redactText(old, {}) === old) {
      reasons.push(`${file.path}: the change looks like it holds a secret or personal identifier`);
    }
  }
  return { count, reasons };
}

/** Empty means the patch is within the category. */
export function validatePatch(
  files: readonly FileChange[],
  category: Category,
  protectedPaths: readonly string[],
  tree: readonly TreeEntry[],
): string[] {
  const reasons: string[] = [];
  if (files.length === 0) reasons.push("the patch changes nothing");
  if (files.length > category.maxFiles) reasons.push(`at most ${category.maxFiles} files may change`);
  let total = 0;
  for (const file of files) {
    if (!isAllowedPath(file.path, category, protectedPaths)) reasons.push(`${file.path}: path is not allowed`);
    // A new file, a symlink or a submodule is not a regular file in the commit.
    if (tree.find((e) => e.path === file.path)?.mode !== REGULAR) reasons.push(`${file.path}: not a regular file`);
    const result = changedLines(file);
    total += result.count;
    reasons.push(...result.reasons);
  }
  if (total > category.maxChangedLines) reasons.push(`at most ${category.maxChangedLines} lines may change`);
  return [...new Set(reasons)];
}
