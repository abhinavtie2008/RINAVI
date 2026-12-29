import type { BotConfig } from "../config/config.ts";
import type { RemediationProposal } from "../domain/models.ts";

function globToRegExp(pattern: string): RegExp {
  const source = pattern
    .split(/(\*\*\/|\*\*|\*)/)
    .map((part) => {
      if (part === "**/") return "(?:.*/)?";
      if (part === "**") return ".*";
      if (part === "*") return "[^/]*";
      return part.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
    })
    .join("");
  return new RegExp(`^${source}$`, "i");
}

/** A path that is not plainly repository-relative counts as protected. */
export function isProtectedPath(path: string, patterns: readonly string[]): boolean {
  const segments = path.split("/");
  if (path.includes("\\") || segments.some((s) => s === "" || s === "." || s === "..")) return true;
  return patterns.some((pattern) => globToRegExp(pattern).test(path));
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
