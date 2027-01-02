// An on-demand graph of files at one commit. Relations come from static import
// statements and Markdown links, each with the line it was read from. Calls and
// symbols are not derived. Nothing is stored.
import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import type { RepositoryEntity, RepositoryRelation } from "../domain/models.ts";
import { buildEvidence } from "../evidence/evidence.ts";
import { moduleOf } from "./summary.ts";

export interface SourceFile {
  path: string;
  content: string;
}

export interface Graph {
  repository: string;
  commitSha: string;
  entities: RepositoryEntity[];
  relations: RepositoryRelation[];
}

const MAX_FILE = 512 * 1024;
const MAX_LINE = 1000;
export const WANTED = /\.(ts|tsx|js|mjs|py|md|ya?ml)$/;

const plain = (path: string): boolean => path.split("/").every((s) => s !== "" && s !== "." && s !== "..");

/** Reads only files whose bytes are exactly the commit's, checked by blob hash. */
export function readVerifiedFiles(root: string, tree: ReadonlyArray<{ path: string; sha: string }>) {
  const files: SourceFile[] = [];
  let excluded = 0;
  for (const entry of tree) {
    if (plain(entry.path) && !WANTED.test(entry.path)) continue;
    try {
      const full = join(root, entry.path);
      const info = lstatSync(full);
      if (!plain(entry.path) || !info.isFile() || info.size > MAX_FILE) throw new Error("skip");
      const bytes = readFileSync(full);
      const hash = createHash("sha1").update(`blob ${bytes.byteLength}\0`).update(bytes).digest("hex");
      if (hash !== entry.sha) throw new Error("differs");
      files.push({ path: entry.path, content: bytes.toString("utf8") });
    } catch {
      excluded += 1;
    }
  }
  return { files, excluded };
}

const isTestFile = (path: string): boolean => /(^|\/)(tests?|e2e)\/|\.(test|spec)\.[a-z]+$/.test(path);

/** Repository paths a line of code or Markdown refers to. */
function targets(path: string, line: string, exists: (p: string) => boolean): string[] {
  const dir = posix.dirname(path);
  const found: string[] = [];
  const first = (candidates: string[]) => {
    const hit = candidates.find(exists);
    if (hit) found.push(hit);
  };
  if (/\.(ts|tsx|js|mjs)$/.test(path)) {
    const spec = /(?:\bfrom|^\s*import|\bimport\()\s*["'](\.{1,2}\/[^"']+)["']/.exec(line)?.[1];
    if (spec) {
      const base = posix.join(dir, spec);
      first([base, `${base}.ts`, `${base}.tsx`, `${base}.js`, `${base}/index.ts`, base.replace(/\.js$/, ".ts")]);
    }
  } else if (path.endsWith(".py")) {
    const match = /^\s*(?:from (app(?:\.\w+)*) import ([\w, ]+)|import (app(?:\.\w+)+))/.exec(line);
    const module = match?.[1] ?? match?.[3];
    if (module) {
      const base = `backend/${module.replaceAll(".", "/")}`;
      // "from a.b import c" may name a module c inside package a.b.
      const names = (match?.[2] ?? "").split(",").map((n) => n.trim().split(" ")[0]!).filter(Boolean);
      const submodules = names.map((n) => `${base}/${n}.py`).filter(exists);
      if (submodules.length > 0) found.push(...submodules);
      else first([`${base}.py`, `${base}/__init__.py`]);
    }
  } else if (path.endsWith(".md")) {
    for (const match of line.matchAll(/\]\(([^()\s#:]+)(?:#[^()\s]*)?\)/g)) {
      first([posix.join(dir, match[1]!)]);
    }
  }
  return found;
}

export function buildGraph(repository: string, commitSha: string, files: readonly SourceFile[]): Graph {
  const paths = new Set(files.map((f) => f.path));
  const entities = new Map<string, RepositoryEntity>();
  const relations = new Map<string, RepositoryRelation>();
  const relate = (kind: RepositoryRelation["kind"], fromId: string, toId: string, path: string, line: number) => {
    const key = `${kind} ${fromId} ${toId}`;
    if (relations.has(key)) return;
    const evidence = [buildEvidence({ repository, commitSha, path, startLine: line, endLine: line })];
    relations.set(key, { kind, fromId, toId, evidence });
  };

  for (const file of files) {
    const id = `file:${file.path}`;
    const kind = file.path.startsWith(".github/workflows/") ? "workflow" : file.path.endsWith(".md") ? "document" : "file";
    entities.set(id, { id, kind, name: posix.basename(file.path), path: file.path });
    const module = moduleOf(file.path);
    entities.set(`module:${module}`, { id: `module:${module}`, kind: "module", name: module });
    relate("contains", `module:${module}`, id, file.path, 1);
    const lines = file.content.split("\n");
    lines.forEach((raw, index) => {
      // "from app.x import (" continues up to the closing bracket.
      let line = raw.slice(0, MAX_LINE);
      if (file.path.endsWith(".py") && /^\s*from app[\w.]* import \($/.test(line.trimEnd())) {
        const names = [];
        for (const next of lines.slice(index + 1, index + 50)) {
          const code = next.slice(0, MAX_LINE).split("#")[0]!;
          names.push(code.split(")")[0]!.trim());
          if (code.includes(")")) break;
        }
        line = `${line.trimEnd().slice(0, -1)}${names.join(" ")}`;
      }
      for (const target of targets(file.path, line, (p) => paths.has(p))) {
        const relation = file.path.endsWith(".md") ? "documents" : isTestFile(file.path) ? "tests" : "imports";
        relate(relation, id, `file:${target}`, file.path, index + 1);
      }
    });
  }
  return { repository, commitSha, entities: [...entities.values()], relations: [...relations.values()] };
}
