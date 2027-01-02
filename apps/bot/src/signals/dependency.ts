// What one Dependabot pull request changes. It reads Dependabot's own text and
// updates nothing.
import type { AuditReader, RepositoryReader } from "../github/reader.ts";
import { checksSection } from "../intel/checks.ts";
import { capped, link, quote, type Report, section, trusted } from "../intel/facts.ts";
import { advisoryLink } from "./security.ts";

export interface Update {
  name: string;
  from: string;
  to: string;
}

const ROW = /^\| *\[?`?([@\w./-]{1,100})`?\]?(?:\([^)\s]*\))? *\| *`([\w.+-]{1,50})` *\| *`([\w.+-]{1,50})` *\|/;
const SINGLE = /\bbump ([@\w./-]{1,100}) from ([\w.+-]{1,50}) to ([\w.+-]{1,50})/i;
const LINE = /^Updates `([@\w./-]{1,100})` from ([\w.+-]{1,50}) to ([\w.+-]{1,50})/;

/** The packages Dependabot names: its table, its "Updates" lines, else the title. */
export function parseUpdates(title: string, body: string): Update[] {
  const found = new Map<string, Update>();
  const add = (m: RegExpExecArray | null) => {
    // A trailing full stop ends the sentence, not the version.
    if (m && !found.has(m[1]!)) found.set(m[1]!, { name: m[1]!, from: m[2]!, to: m[3]!.replace(/\.$/, "") });
  };
  // Release notes are quoted upstream text and could list anything.
  const own = body.split("<details>")[0]!.split("<blockquote>")[0]!;
  for (const line of own.split("\n")) add(ROW.exec(line.slice(0, 1000)));
  for (const line of body.split("\n")) add(LINE.exec(line.slice(0, 1000)));
  if (found.size === 0) add(SINGLE.exec(title.slice(0, 500)));
  return [...found.values()];
}

const ECOSYSTEMS: Record<string, string> = { npm_and_yarn: "npm", pip: "pip", github_actions: "github-actions" };

/** The name Dependabot alerts use for a branch's ecosystem. */
const alertEcosystem = (key: string): string =>
  key === "npm_and_yarn" ? "npm" : key === "github_actions" ? "actions" : key;
// Python treats "-", "_" and "." in a package name as the same.
const packageKey = (ecosystem: string, name: string): string =>
  ecosystem === "pip" ? name.toLowerCase().replace(/[-_.]+/g, "-") : name.toLowerCase();

export async function buildDependencyReport(
  reader: RepositoryReader,
  audit: AuditReader,
  repository: string,
  number: number,
): Promise<Report> {
  const pull = await reader.getPullRequest(number);
  const page = link(repository, `pull/${number}`, `#${number}`);
  const dependabot = pull.author === "dependabot[bot]";
  const updates = dependabot ? parseUpdates(pull.title, pull.body) : [];
  const unknown = { facts: [], status: "unknown" as const, note: "not opened by Dependabot" };

  const sections = await Promise.all([
    section("scope", "Scope", async () => {
      if (!dependabot) return unknown;
      const key = pull.headRef.split("/")[1] ?? "";
      const ecosystem = Object.hasOwn(ECOSYSTEMS, key) ? ECOSYSTEMS[key]! : "unknown";
      const group = /\bthe ([\w-]{1,50}) group\b/.exec(pull.title)?.[1];
      return [
        { text: `Ecosystem: ${ecosystem} (from branch ${quote(pull.headRef, 120)})`, evidence: [page] },
        { text: group ? `Grouped update: group ${quote(group)}` : "Not a grouped update by its title", evidence: [page] },
      ];
    }),
    section("packages", "Packages", async () => {
      if (!dependabot) return unknown;
      const facts = updates.map((u) => ({
        text: `${quote(u.name)}: ${quote(u.from)} to ${quote(u.to)}`,
        evidence: [page],
      }));
      const claimed = Number(/\bwith (\d{1,4}) updates?\b/.exec(pull.title)?.[1] ?? facts.length);
      if (facts.length === 0) return { facts, status: "unknown" as const, note: "no package could be parsed" };
      return capped(facts, facts.length < claimed ? `Only ${facts.length} of ${claimed} updates were parsed.` : undefined);
    }),
    section("advisories", "Security advisories", async () => {
      const mentioned = [...new Set(pull.body.match(/GHSA(?:-[a-z0-9]{4}){3}/g) ?? [])].slice(0, 20);
      if (updates.length === 0) {
        return { facts: [], status: "unknown" as const, note: "no package to compare with the alerts" };
      }
      const { items, truncated } = await audit.listDependabotAlerts();
      const ecosystem = alertEcosystem(pull.headRef.split("/")[1] ?? "");
      const names = new Set(updates.map((u) => packageKey(ecosystem, u.name)));
      const facts = items
        .filter((a) => a.ecosystem === ecosystem && names.has(packageKey(ecosystem, a.package)))
        .map((a) => ({
          text: `dependabot:${a.number}: open ${quote(a.severity, 20)} alert for ${quote(a.package)}`,
          evidence: [
            trusted(repository, a.url, link(repository, `security/dependabot/${a.number}`, "alert")),
            ...advisoryLink(a.ghsaId),
          ],
        }));
      for (const id of mentioned) {
        facts.push({
          text: `${id} is mentioned in the PR text; not confirmed to apply to this update`,
          evidence: advisoryLink(id),
        });
      }
      const note = "Matched to open alerts by ecosystem and package name, not by version.";
      if (!truncated) return { facts, note };
      const cut = `${note} The alert list was cut.`;
      return facts.length ? { facts, note: cut } : { facts, status: "unknown" as const, note: cut };
    }),
    checksSection(reader, repository, pull.headSha, pull.baseRef),
  ]);

  return {
    schemaVersion: 1,
    kind: "dependency-update",
    repository,
    subject: `#${number}`,
    baseSha: pull.baseSha,
    headSha: pull.headSha,
    sections,
  };
}
