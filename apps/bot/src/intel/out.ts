// Where a report may be written. Inside the repository only the ignored
// bot-report folder is allowed, so a report never edits a protected file.
import { closeSync, constants, mkdirSync, openSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";

/** Follows symlinks in the part of the path that already exists. */
function real(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    const parent = dirname(path);
    return parent === path ? path : join(real(parent), basename(path));
  }
}

export function safeOutDir(out: string, checkout: string): boolean {
  const inside = relative(real(resolve(checkout)), real(resolve(out))).split(sep).join("/");
  if (inside === ".." || inside.startsWith("../")) return true;
  return inside === "apps/bot/bot-report" || inside.startsWith("apps/bot/bot-report/");
}

/** Writes report files, refusing to follow a symlink left at a file's name. */
export function writeReports(out: string, files: Record<string, string>): void {
  mkdirSync(out, { recursive: true });
  const flags = constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW;
  for (const [name, content] of Object.entries(files)) {
    const file = openSync(join(out, name), flags);
    try {
      writeFileSync(file, content);
    } finally {
      closeSync(file);
    }
  }
}
