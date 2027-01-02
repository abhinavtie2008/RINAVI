
// Matched without a RegExp: a config pattern cannot cause backtracking, and no
// character in a path is special. Work is pattern length times path length.
export function matchesGlob(pattern: string, path: string, exactCase = false): boolean {
  const fold = (s: string) => (exactCase ? s : s.toLowerCase());
  const parts = fold(pattern).match(/\*\*\/|\*\*|\*|[^*]/g) ?? [];
  const text = fold(path);
  let reach = new Set([0]);
  for (const part of parts) {
    const next = new Set<number>();
    const first = Math.min(...reach);
    if (part === "**") {
      for (let i = first; i <= text.length; i += 1) next.add(i);
    } else if (part === "**/") {
      for (const i of reach) next.add(i);
      for (let i = first + 1; i <= text.length; i += 1) if (text[i - 1] === "/") next.add(i);
    } else if (part === "*") {
      for (const start of reach) {
        for (let i = start; i <= text.length && !next.has(i); i += 1) {
          next.add(i);
          if (text[i] === "/") break;
        }
      }
    } else {
      for (const i of reach) if (text[i] === part) next.add(i + 1);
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

export interface Category {
  id: string;
  description: string;
  /** A patched file must match one of these. */
  allowedPaths: string[];
  /** On top of the protected paths, and wins over `allowedPaths`. */
  prohibitedPaths: string[];
  requiredChecks: string[];
  maxFiles: number;
  maxChangedLines: number;
  /** An issue needs one of these labels, which only collaborators can add. */
  sourceLabels: string[];
}

/** What can be proposed at all. Nothing is usable until the config lists it. */
export const CATEGORIES: Readonly<Record<string, Category>> = {
  "docs-broken-links": {
    id: "docs-broken-links",
    description: "Repair a broken relative link in Markdown when exactly one file can be meant",
    allowedPaths: ["README.md", "docs/**/*.md"],
    // Governance, gate, evaluation and participant records stay with people.
    prohibitedPaths: [
      "docs/compliance/**",
      "docs/operations/**",
      "docs/architecture/decisions/**",
      "docs/planning/**",
      "docs/evaluation/**",
      "docs/discovery/**",
    ],
    requiredChecks: ["doc-links"],
    maxFiles: 3,
    maxChangedLines: 20,
    sourceLabels: ["rinavi-fix:doc-links"],
  },
};

export const isAllowedPath = (path: string, category: Category, protectedPaths: readonly string[]): boolean =>
  !isProtectedPath(path, [...protectedPaths, ...category.prohibitedPaths]) &&
  // Blocking ignores case; allowing does not.
  category.allowedPaths.some((pattern) => matchesGlob(pattern, path, true));
