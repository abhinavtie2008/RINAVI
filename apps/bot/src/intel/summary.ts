// A pull request summary built only from what GitHub returns.
import type { RepositoryReader } from "../github/reader.ts";
import { checksSection } from "./checks.ts";
import { capped, type Evidence, type Fact, link, quote, type Report, section, trusted } from "./facts.ts";
import type { Graph } from "./graph.ts";

const MODULES = ["backend", "apps/web", "apps/bot", "catalog", "infra", "docs", "scripts", ".github"];
export const moduleOf = (path: string): string =>
  MODULES.find((m) => path === m || path.startsWith(`${m}/`)) ?? (path.includes("/") ? path.split("/")[0]! : "(root)");

const isTest = (path: string): boolean => /(^|\/)(tests?|e2e)\/|\.(test|spec)\.[a-z]+$|(^|\/)test_[^/]+\.py$/.test(path);
const isDoc = (path: string): boolean => /^docs\/|\.mdx?$/i.test(path);

/** The "Summary" section if there is one, else the first paragraph. */
function purposeOf(body: string): string {
  const text = body.replace(/<!--[\s\S]*?(-->|$)/g, "");
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => /^##\s+summary\s*$/i.test(l));
  const rest = lines.slice(start + 1).map((l) => l.trim());
  const first = rest.findIndex((l) => l !== "" && !l.startsWith("#"));
  if (first < 0) return "";
  const end = rest.findIndex((l, i) => i > first && (l === "" || l.startsWith("#")));
  return rest.slice(first, end < 0 ? undefined : end).join(" ");
}

export async function buildPrSummary(
  reader: RepositoryReader,
  repository: string,
  number: number,
  graph?: Graph,
): Promise<Report> {
  const pull = await reader.getPullRequest(number);
  const page = link(repository, `pull/${number}`, `#${number}`);
  const filesPage = link(repository, `pull/${number}/files`, "files");
  const fileLink = (path: string, status: string): Evidence =>
    link(repository, `blob/${status === "removed" ? pull.baseSha : pull.headSha}/${path}`, "file");
  // Read once; each section that needs it reports unknown if it failed.
  const files = reader.listFiles(number).then((list) => {
    if (pull.changedFiles !== null && list.length < pull.changedFiles) throw new Error("incomplete file list");
    return list;
  });
  const commits = reader.listCommits(number);
  files.catch(() => {});
  commits.catch(() => {});

  const sections = await Promise.all([
    section("purpose", "Purpose (as the author states it)", async () => {
      const stated = purposeOf(pull.body);
      const facts = [{ text: `Title: ${quote(pull.title)}`, evidence: [page] }];
      if (!stated) return { facts, status: "unknown" as const, note: "no description" };
      return [...facts, { text: `Description: ${quote(stated, 500)}`, evidence: [page] }];
    }),
    section("commits", "Commits", async () => {
      const list = await commits;
      const facts = list.map((c) => ({
        text: quote(c.message.split("\n")[0] ?? ""),
        evidence: [link(repository, `commit/${c.sha}`, c.sha.slice(0, 7))],
      }));
      // GitHub returns at most 250 commits for a pull request.
      return capped(facts, list.length >= 250 ? "GitHub returns only the first 250 commits." : undefined);
    }),
    section("files", "Changed files", async () => {
      const list = await files;
      const facts = list.map((f) => ({
        text: `${f.status}: ${quote(f.path)}${f.previousPath ? ` (was ${quote(f.previousPath)})` : ""}`,
        evidence: [fileLink(f.path, f.status)],
      }));
      return capped(facts);
    }),
    section("areas", "Likely affected areas", async () => {
      const list = await files;
      const facts: Fact[] = [...new Set(list.map((f) => moduleOf(f.path)))].sort().map((m) => ({
        text: `${quote(m)}: ${list.filter((f) => moduleOf(f.path) === m).length} changed file(s)`,
        evidence: [filesPage],
      }));
      const changed = new Set(list.map((f) => `file:${f.path}`));
      for (const r of graph?.relations ?? []) {
        if (r.kind !== "imports" || !changed.has(r.toId) || changed.has(r.fromId)) continue;
        facts.push({
          text: `${quote(r.fromId.slice(5))} imports changed ${quote(r.toId.slice(5))}`,
          evidence: r.evidence.map((e) => ({ label: "import", url: e.url })),
        });
      }
      return capped(facts);
    }),
    section("tests-docs", "Relevant tests and docs", async () => {
      const list = await files;
      const facts: Fact[] = list
        .filter((f) => isTest(f.path) || isDoc(f.path))
        .map((f) => ({
          text: `Changed ${isTest(f.path) ? "test" : "doc"}: ${quote(f.path)}`,
          evidence: [fileLink(f.path, f.status)],
        }));
      const changed = new Set(list.map((f) => `file:${f.path}`));
      for (const r of graph?.relations ?? []) {
        if ((r.kind !== "tests" && r.kind !== "documents") || !changed.has(r.toId) || changed.has(r.fromId)) continue;
        facts.push({
          text: `${quote(r.fromId.slice(5))} ${r.kind} ${quote(r.toId.slice(5))}`,
          evidence: r.evidence.map((e) => ({ label: r.kind, url: e.url })),
        });
      }
      const note = graph ? "Unchanged tests and docs come from static imports and links only." : "No repository graph.";
      return capped(facts, note);
    }),
    section("breaking", "Breaking-change indicators", async () => {
      const [list, history] = await Promise.all([files, commits]);
      const marks = (s: string) => /^[a-z]+(\([^)\n]*\))?!:|^BREAKING[ -]CHANGE/m.test(s.slice(0, 65_536));
      const facts: Fact[] = [];
      if (marks(pull.title) || marks(pull.body)) {
        facts.push({ text: "The pull request text marks a breaking change", evidence: [page] });
      }
      for (const c of history.filter((c) => marks(c.message))) {
        facts.push({ text: "A commit message marks a breaking change", evidence: [link(repository, `commit/${c.sha}`, "commit")] });
      }
      for (const f of list) {
        if (f.status === "removed" || f.status === "renamed") {
          facts.push({ text: `File ${f.status}: ${quote(f.previousPath ?? f.path)}`, evidence: [filesPage] });
        } else if (/(^|\/)(migrations|alembic\/versions)\//.test(f.path)) {
          facts.push({ text: `Database migration: ${quote(f.path)}`, evidence: [fileLink(f.path, f.status)] });
        }
      }
      const partial = history.length >= 250 ? "Only the first 250 commits were scanned. " : "";
      return capped(facts, `${partial}Finding none is not proof that nothing breaks.`);
    }),
    section("threads", "Unresolved review threads", async () => {
      const open = (await reader.listReviewThreads(number)).filter((t) => !t.resolved);
      const facts = open.map((t) => ({
        text: `${quote(t.path)}${t.line ? ` line ${t.line}` : ""}${t.outdated ? " (outdated)" : ""}`,
        evidence: [trusted(repository, t.url, link(repository, `pull/${number}`, "thread"))],
      }));
      return capped(facts);
    }),
    section("reviews", "Reviews", async () => {
      // Newest first, so a cut drops the oldest.
      const facts = (await reader.listReviews(number)).reverse().map((r) => ({
        text: `${quote(r.author, 60)}: ${quote(r.state, 30)}`,
        evidence: [trusted(repository, r.url, link(repository, `pull/${number}`, "review"))],
      }));
      return capped(facts);
    }),
    checksSection(reader, repository, pull.headSha, pull.baseRef),
  ]);

  return {
    schemaVersion: 1,
    kind: "pr-summary",
    repository,
    subject: `#${number}`,
    baseSha: pull.baseSha,
    headSha: pull.headSha,
    sections,
  };
}
