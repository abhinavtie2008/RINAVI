// Documentation and governance audits of a checkout. Findings are for a person
// to review. Nothing here edits a document or judges which side is right.
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { AuditReader, RepositoryReader } from "../github/reader.ts";
import { buildEvidence } from "../evidence/evidence.ts";
import { capped, type Evidence, type Fact, link, quote, type Report, section } from "../intel/facts.ts";

export interface Doc {
  path: string;
  lines: string[];
  /** Some of the file was not read. */
  partial?: boolean;
}

export interface DocsInput {
  root: string;
  docs: Doc[];
  repository: string;
  commitSha: string;
  /** Output of `scripts/check_doc_links.py`, if it was run. */
  linkReport?: string;
  reader?: AuditReader;
  pull?: { reader: RepositoryReader; number: number };
}

const MAX_FILE = 512 * 1024;
const MAX_LINE = 20_000;

/** The Markdown the repository's link checker covers: root, docs/, .github/. */
export function readDocs(root: string): Doc[] {
  const docs: Doc[] = [];
  const visit = (dir: string, deep: boolean) => {
    let entries: string[];
    try {
      entries = readdirSync(join(root, dir)).sort();
    } catch {
      return;
    }
    for (const name of entries) {
      const path = dir ? `${dir}/${name}` : name;
      const info = lstatSync(join(root, path));
      if (info.isDirectory() && deep) visit(path, true);
      else if (info.isFile() && name.endsWith(".md")) {
        if (info.size > MAX_FILE) docs.push({ path, lines: [], partial: true });
        else {
          const lines = readFileSync(join(root, path), "utf8").split("\n");
          const partial = lines.some((l) => l.length > MAX_LINE);
          docs.push({ path, lines: lines.map((l) => l.slice(0, MAX_LINE)), ...(partial ? { partial } : {}) });
        }
      }
    }
  };
  visit("", false);
  visit("docs", true);
  visit(".github", true);
  return docs;
}

interface Hit {
  doc: Doc;
  line: number;
  value: string;
}

// The only figures compared. A wider match reads unrelated periods as a clash.
const SUBJECTS: Array<[string, RegExp]> = [
  ["session lifetime", /session (ttl|token|lifetime)|session_ttl|^\| *`sessions`/i],
  ["interview note retention", /\b(interview|pilot) (notes|folder)\b|^\| *pilot folder/i],
  ["recording retention", /\brecordings?\b.*\b(deleted|retained|kept)\b/i],
  ["account retention", /\baccounts?\b.*\b(deleted|retained|kept) (after|for|within)\b/i],
  ["audit log retention", /\baudit (log|trail|records?)\b.*\b(deleted|retained|kept)\b/i],
];
const DURATION = /\b(\d{1,4}) ?(hour|day|week|month|year)s?\b/gi;
const GOVERNANCE_DOC = /^docs\/(compliance|operations|planning)\//;

export async function auditDocs(input: DocsInput): Promise<Report> {
  const { root, docs, repository, commitSha } = input;
  const at = (path: string, line: number): Evidence => ({
    label: `${path}:${line}`,
    url: buildEvidence({ repository, commitSha, path, startLine: line, endLine: line }).url,
  });
  const each = (visit: (doc: Doc, text: string, line: number) => void) => {
    for (const doc of docs) doc.lines.forEach((text, i) => visit(doc, text, i + 1));
  };

  const unread = docs.filter((d) => d.partial).map((d) => d.path);
  /** Says what was skipped; with nothing found, that makes the answer unknown. */
  const searched = (facts: Fact[], note?: string) => {
    const skipped = unread.length ? `Not fully read: ${unread.slice(0, 5).map((p) => quote(p)).join(", ")}.` : "";
    const result = capped(facts, [note, skipped].filter(Boolean).join(" ") || undefined);
    return skipped && facts.length === 0 ? { ...result, status: "unknown" as const } : result;
  };

  const sections = await Promise.all([
    section("links", "Broken local links", async () => {
      const report = input.linkReport ?? "";
      const facts: Fact[] = [];
      for (const raw of report.split("\n")) {
        const hit = /^([^:]{1,300}\.md):(\d{1,6}): broken link -> (.{1,500})$/.exec(raw.trimEnd());
        if (hit) facts.push({ text: `${quote(hit[1]!)} links to ${quote(hit[3]!)}`, evidence: [at(hit[1]!, Number(hit[2]))] });
      }
      if (facts.length === 0 && !/^All relative links resolve in \d+ Markdown files\.$/m.test(report)) {
        return { facts, status: "unknown" as const, note: "run scripts/check_doc_links.py and pass its output" };
      }
      return capped(facts, "From scripts/check_doc_links.py, which skips web links and anchors.");
    }),

    section("references", "Commit and branch references", async () => {
      const reader = input.reader;
      if (!reader) return { facts: [], status: "unknown" as const, note: "not checked: no GitHub read access" };
      const commits = new Map<string, Hit>();
      const branches = new Map<string, Hit>();
      const prefix = `https://github.com/${repository}/`;
      each((doc, text, line) => {
        // Migration and image IDs look the same, so bare hex needs the word too.
        const commitLine = /\b(commits?|sha)\b/i.test(text) && !/\b(migration|image)s?\b/i.test(text);
        for (const m of text.matchAll(/`([0-9a-f]{7,40})`|\/commit\/([0-9a-f]{7,40})\b/g)) {
          if (m[1] !== undefined && !commitLine) continue;
          const ref = (m[1] ?? m[2])!;
          if (/\d/.test(ref) && /[a-f]/.test(ref) && !commits.has(ref)) commits.set(ref, { doc, line, value: ref });
        }
        for (let i = text.indexOf(prefix); i >= 0; i = text.indexOf(prefix, i + 1)) {
          // Keeps the slashes: a branch name may contain them.
          const rest = /^(?:tree|blob)\/([A-Za-z0-9._/-]{1,200})/.exec(text.slice(i + prefix.length))?.[1];
          const value = rest?.replace(/[./]+$/, "");
          const first = value?.split("/")[0];
          if (value && first && !/^[0-9a-f]{7,40}$/.test(first) && !/^v\d/.test(first) && !branches.has(value)) {
            branches.set(value, { doc, line, value });
          }
        }
      });
      const facts: Fact[] = [];
      const checked = [...commits.values()].slice(0, 100);
      for (const hit of checked) {
        if (!(await reader.commitExists(hit.value))) {
          facts.push({ text: `Commit ${quote(hit.value)} was not found`, evidence: [at(hit.doc.path, hit.line)] });
        }
      }
      const existing = (await reader.listBranches()).map((b) => b.name);
      const gone = new Set<string>();
      for (const hit of branches.values()) {
        const name = hit.value.split("/")[0]!;
        if (gone.has(name) || existing.some((b) => hit.value === b || hit.value.startsWith(`${b}/`))) continue;
        gone.add(name);
        facts.push({ text: `Branch or tag ${quote(name)} is not a branch now`, evidence: [at(hit.doc.path, hit.line)] });
      }
      const left = commits.size - checked.length;
      const result = searched(facts, left > 0 ? `${left} commit references were not checked.` : undefined);
      return left > 0 && facts.length === 0 ? { ...result, status: "unknown" as const } : result;
    }),

    section("drift", "Documents naming paths that do not exist", async () => {
      const facts: Fact[] = [];
      each((doc, text, line) => {
        for (const m of text.matchAll(/`((?:apps|backend|docs|scripts|infra|catalog|\.github)\/[A-Za-z0-9._/-]{1,200})`/g)) {
          const path = m[1]!;
          // "..." and YYYY mark a placeholder, not a file.
          if (/\.\.|YYYY/.test(path) || existsSync(join(root, path))) continue;
          facts.push({ text: `${quote(path)} is named but not in the checkout`, evidence: [at(doc.path, line)] });
        }
      });
      return searched(facts, "A path may be planned or historical; review before changing anything.");
    }),

    section("architecture", "Architecture decision references", async () => {
      const records = new Map<string, Doc[]>();
      for (const doc of docs) {
        const id = /^docs\/architecture\/decisions\/(\d{4})-/.exec(doc.path)?.[1];
        if (id) records.set(id, [...(records.get(id) ?? []), doc]);
      }
      const facts: Fact[] = [];
      for (const [id, list] of records) {
        if (list.length > 1) {
          facts.push({ text: `ADR-${id} is used by two or more records`, evidence: list.map((d) => at(d.path, 1)) });
        }
      }
      const missing = new Set<string>();
      each((doc, text, line) => {
        for (const m of text.matchAll(/\bADR[- ](\d{4})\b/g)) {
          if (records.has(m[1]!) || missing.has(m[1]!)) continue;
          missing.add(m[1]!);
          facts.push({ text: `ADR-${m[1]} is referred to, but there is no such record`, evidence: [at(doc.path, line)] });
        }
      });
      return searched(facts);
    }),

    section("governance", "Compliance and governance: possible disagreements (flag only)", async () => {
      const facts: Fact[] = [];
      for (const [subject, pattern] of SUBJECTS) {
        const hits: Array<Hit & { values: Set<string> }> = [];
        const counted = new Set<string>();
        each((doc, text, line) => {
          if (!doc.path.startsWith("docs/compliance/") && !doc.path.startsWith("docs/operations/")) return;
          if (!pattern.test(text)) return;
          const values = new Set([...text.matchAll(DURATION)].map((m) => `${m[1]} ${m[2]!.toLowerCase()}s`));
          const value = [...values].join(" and ");
          // One hit per document and figure keeps the comparison small.
          const key = `${doc.path}\n${value}`;
          if (values.size && !counted.has(key) && counted.size < 200) {
            counted.add(key);
            hits.push({ doc, line, values, value });
          }
        });
        // Two documents disagree when they share no figure at all.
        let clash: [(typeof hits)[number], (typeof hits)[number]] | undefined;
        for (const a of hits) {
          const b = hits.find((o) => a.doc.path < o.doc.path && ![...a.values].some((v) => o.values.has(v)));
          if (b) {
            clash = [a, b];
            break;
          }
        }
        if (!clash) continue;
        const [a, b] = clash;
        facts.push({
          text:
            `Possible disagreement on ${subject}: ${quote(a.doc.path)} says ${a.value}, ` +
            `${quote(b.doc.path)} says ${b.value}. Owner review recommended`,
          evidence: [at(a.doc.path, a.line), at(b.doc.path, b.line)],
        });
      }
      const open = new Map<string, Hit>();
      each((doc, text, line) => {
        const item = /^\s*- \[ \] \*\*(\d{1,4})\./.exec(text)?.[1];
        if (item && GOVERNANCE_DOC.test(doc.path)) open.set(item, { doc, line, value: item });
      });
      each((doc, text, line) => {
        if (!GOVERNANCE_DOC.test(doc.path)) return;
        for (const m of text.matchAll(/\bitem (\d{1,4}) (?:is|has been|was) (signed off|complete|done|met)\b/gi)) {
          const box = open.get(m[1]!);
          // "until item 83 is signed off" states a condition, not a fact.
          const before = text.slice(0, m.index).split(/[.;|]/).at(-1)!;
          if (!box || /\b(until|once|when|after|before|if|unless|whether|not)\b/i.test(before)) continue;
          facts.push({
            text:
              `Possible disagreement on item ${m[1]}: it is unticked in ${quote(box.doc.path)} but ` +
              `${quote(doc.path)} says it is ${m[2]!.toLowerCase()}. Owner review recommended`,
            evidence: [at(box.doc.path, box.line), at(doc.path, line)],
          });
        }
      });
      return searched(
        facts,
        "Only a few retention periods and checklist items are compared, line by line. " +
          "Finding nothing is not proof that the documents agree or comply. The Bot edits no document.",
      );
    }),

    section("evidence", "Changelog and test evidence for a pull request", async () => {
      if (!input.pull) return { facts: [], status: "unknown" as const, note: "no pull request given (--pr)" };
      const { reader, number } = input.pull;
      const files = (await reader.listFiles(number)).map((f) => f.path);
      const page = link(repository, `pull/${number}/files`, `#${number} files`);
      const code = files.filter(
        (p) => /^(backend\/app|apps\/[^/]+\/src|scripts)\//.test(p) && !/(^|\/)(tests?|e2e)\/|\.(test|spec)\./.test(p),
      );
      const facts: Fact[] = [];
      if (code.length && !files.includes("CHANGELOG.md")) {
        facts.push({ text: `${code.length} code file(s) changed and CHANGELOG.md did not`, evidence: [page] });
      }
      if (code.length && !files.some((p) => /(^|\/)(tests?|e2e)\/|\.(test|spec)\.[a-z]+$/.test(p))) {
        facts.push({ text: `${code.length} code file(s) changed and no test file did`, evidence: [page] });
      }
      return capped(facts, "Based on file names; existing tests may already cover the change.");
    }),
  ]);

  return {
    schemaVersion: 1,
    kind: "docs-audit",
    repository,
    subject: commitSha.slice(0, 7),
    baseSha: null,
    headSha: commitSha,
    sections,
  };
}
