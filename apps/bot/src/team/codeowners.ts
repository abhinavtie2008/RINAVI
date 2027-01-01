// CODEOWNERS and configured areas, matched with the Bot's linear glob matcher.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { TeamConfig } from "../config/config.ts";
import { matchesGlob } from "../remediation/policy.ts";

function globs(pattern: string): string[] {
  if (pattern === "*") return ["**"];
  const anchored = pattern.startsWith("/") || pattern.slice(0, -1).includes("/");
  const bare = pattern.startsWith("/") ? pattern.slice(1) : pattern;
  const base = anchored ? bare : `**/${bare}`;
  if (base.endsWith("/")) return [`${base}**`];
  // "docs/*" is the files in docs only; a plain name also covers a folder.
  return base.slice(base.lastIndexOf("/") + 1).includes("*") ? [base] : [base, `${base}/**`];
}

/** The owners of a path: the last matching line wins. */
export function codeownersOf(text: string, path: string): string[] {
  let owners: string[] = [];
  for (const line of text.split("\n").slice(0, 1000)) {
    const [pattern, ...rest] = line.slice(0, 300).split("#")[0]!.trim().split(/\s+/);
    if (pattern && globs(pattern).some((glob) => matchesGlob(glob, path))) owners = rest;
  }
  return owners;
}

export function readCodeowners(checkout: string): string | null {
  try {
    return readFileSync(join(checkout, ".github", "CODEOWNERS"), "utf8").slice(0, 100_000);
  } catch {
    return null;
  }
}

/** Owners from CODEOWNERS and configured areas, without the `@`. Null if neither is known. */
export function ownersOf(codeowners: string | null, team: TeamConfig, path: string): string[] | null {
  const configured = team.areas.filter((a) => path.startsWith(a.prefix)).flatMap((a) => a.logins);
  if (codeowners === null && configured.length === 0) return null;
  const listed = codeownersOf(codeowners ?? "", path).map((o) => o.replace(/^@/, ""));
  return [...new Set([...listed, ...configured])];
}
