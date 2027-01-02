// The same links scripts/check_doc_links.py checks, and a repair that only
// applies when exactly one file in the commit can be meant.
import { posix } from "node:path";

// [text](target) and ![alt](target); the target ends at whitespace or ")".
export const LINK = /!?\[[^\]\n]{0,300}\]\([ \t]{0,5}<?([^)\s>]{1,500})>?(?:[ \t]{1,5}"[^"\n]{0,200}")?[ \t]{0,5}\)/g;
const FENCE = /^\s*(```|~~~)/;
// Python's splitlines breaks on these too, so lines would not line up with it.
const ODD_BREAK = /\r(?!\n)|[\v\f\x1c-\x1e\x85\u2028\u2029]/;
const INLINE_CODE = /`[^`\n]*`/g;
// Any scheme, a protocol-relative address or an in-page anchor is not a path.
const SKIP = /^([a-z][a-z0-9+.-]*:|\/\/|#)/i;

export interface LinkFix {
  after: string;
  changes: Array<{ line: number; from: string; to: string }>;
  /** Broken targets with no single candidate. */
  unfixable: string[];
}

const decoded = (text: string): string => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

const exists = (path: string, paths: readonly string[]): boolean =>
  path === "." || paths.some((p) => p === path || p.startsWith(`${path}/`));

/** Symlinks and submodules, whose contents the commit does not list. */
interface Files {
  paths: readonly string[];
  opaque: readonly string[];
}

/** Where a repaired link may point: documents, never code, catalog or fixtures. */
const document = (path: string): boolean => path.startsWith("docs/") || (!path.includes("/") && path.endsWith(".md"));

/** The replacement target, null for a broken link with none, undefined if it works. */
function repair(file: string, target: string, { paths, opaque }: Files): string | null | undefined {
  if (SKIP.test(target)) return undefined;
  const cut = target.search(/[#?]/);
  const [path, rest] = cut < 0 ? [target, ""] : [target.slice(0, cut), target.slice(cut)];
  if (!path) return undefined;
  const from = path.startsWith("/") ? "." : posix.dirname(file);
  const resolved = posix.join(from, decoded(path).replace(/^\/+/, "")).replace(/\/$/, "");
  // Through a link or submodule it may well work, so it is left alone.
  if (exists(resolved, paths) || opaque.some((o) => resolved.startsWith(`${o}/`))) return undefined;
  const name = posix.basename(resolved);
  const found = paths.filter((p) => posix.basename(p) === name);
  const only = found.length === 1 ? found[0]! : "";
  if (!document(only) || opaque.includes(only) || !/^[A-Za-z0-9._/-]+$/.test(only)) return null;
  return `${posix.relative(posix.dirname(file), only)}${rest}`;
}

export function fixLinks(
  file: string,
  content: string,
  paths: readonly string[],
  opaque: readonly string[] = [],
): LinkFix {
  if (ODD_BREAK.test(content)) return { after: content, changes: [], unfixable: ["unusual line breaks"] };
  const changes: LinkFix["changes"] = [];
  const unfixable: string[] = [];
  let fenced = false;
  const lines = content.split("\n").map((line, index) => {
    if (FENCE.test(line)) fenced = !fenced;
    if (fenced || FENCE.test(line)) return line;
    // Blanked, not removed, so positions still match the line.
    const visible = line.replace(INLINE_CODE, (code) => " ".repeat(code.length));
    let result = "";
    let done = 0;
    for (const match of visible.matchAll(LINK)) {
      const target = match[1]!;
      const to = repair(file, target, { paths, opaque });
      if (to === undefined) continue;
      if (to === null) {
        unfixable.push(target);
        continue;
      }
      const at = match.index + match[0].indexOf(target, match[0].indexOf("](") + 2);
      result += line.slice(done, at) + to;
      done = at + target.length;
      changes.push({ line: index + 1, from: target, to });
    }
    return result + line.slice(done);
  });
  return { after: lines.join("\n"), changes, unfixable };
}
