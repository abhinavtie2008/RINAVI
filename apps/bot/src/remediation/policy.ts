import type { BotConfig } from "../config/config.ts";
import type { RemediationProposal } from "../domain/models.ts";

// Matched without a RegExp: a config pattern cannot cause backtracking, and no
// character in a path is special. Work is pattern length times path length.
function matchesGlob(pattern: string, path: string): boolean {
  const tokens = pattern.toLowerCase().match(/\*\*\/|\*\*|\*|[^*]/g) ?? [];
  const text = path.toLowerCase();
  let reach = new Set([0]);
  for (const token of tokens) {
    const next = new Set<number>();
    const first = Math.min(...reach);
    if (token === "**") {
      for (let i = first; i <= text.length; i += 1) next.add(i);
    } else if (token === "**/") {
      for (const i of reach) next.add(i);
      for (let i = first + 1; i <= text.length; i += 1) if (text[i - 1] === "/") next.add(i);
    } else if (token === "*") {
      for (const start of reach) {
        for (let i = start; i <= text.length && !next.has(i); i += 1) {
          next.add(i);
          if (text[i] === "/") break;
        }
      }
    } else {
      for (const i of reach) if (text[i] === token) next.add(i + 1);
    }
    if (next.size === 0) return false;
    reach = next;
  }
  return reach.has(text.length);
}

/** A path that is not plainly repository-relative counts as protected. */
export function isProtectedPath(path: string, patterns: readonly string[]): boolean {
  const segments = path.split("/");
  // Control characters have no place in a repository path.
  if (/[\u0000-\u001f\u007f]/.test(path)) return true;
  if (path.includes("\\") || segments.some((s) => s === "" || s === "." || s === "..")) return true;
  return patterns.some((pattern) => matchesGlob(pattern, path));
}

/** Remediation does not exist yet, so the answer is always no, with reasons. */
export function evaluateProposal(
  proposal: RemediationProposal,
  config: BotConfig,
): { allowed: false; reasons: string[] } {
  const reasons = ["remediation is disabled"];
  for (const path of proposal.paths) {
    if (isProtectedPath(path, config.protectedPaths)) reasons.push(`protected path: ${path}`);
  }
  return { allowed: false, reasons };
}
