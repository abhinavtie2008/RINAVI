// The report shape: every fact carries a GitHub link, and a section that could
// not be read says "unknown" instead of looking empty. All text from GitHub is
// shown inside a code span, where mentions, links and HTML are inert.
import { redactText } from "../audit/redact.ts";

export interface Evidence {
  label: string;
  url: string;
}
export interface Fact {
  text: string;
  evidence: Evidence[];
}
export interface Section {
  id: string;
  title: string;
  status: "known" | "none" | "unknown";
  facts: Fact[];
  note?: string;
}
export interface Report {
  schemaVersion: 1;
  kind: "pr-summary" | "pr-dependencies" | "ci-diagnosis" | "security" | "dependency-update" | "docs-audit" |
    "help" | "status" | "next-tasks" | "issue-triage" | "explain" | "team-report";
  repository: string;
  subject: string;
  baseSha: string | null;
  headSha: string | null;
  sections: Section[];
}

/** Untrusted text: redacted, one line, inside a code span. */
export function quote(text: string, max = 200): string {
  const flat = redactText(text.slice(0, 5000), process.env)
    .replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ")
    .replaceAll("`", "'")
    .replaceAll("|", "/")
    .trim();
  return `\`${flat.length > max ? `${flat.slice(0, max)}…` : flat || " "}\``;
}

/** Also encodes what would end a Markdown link or start emphasis in it. */
export const segment = (s: string): string =>
  encodeURIComponent(s).replace(/[()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

export const link = (repository: string, path: string, label: string): Evidence => ({
  label,
  url: `https://github.com/${repository}/${path.split("/").map(segment).join("/")}`,
});

/** Keeps a URL from the API only if it stays inside this repository. */
export const trusted = (repository: string, url: string, fallback: Evidence): Evidence =>
  url.startsWith(`https://github.com/${repository}/`) && /^[A-Za-z0-9:/._#?=&%-]+$/.test(url)
    ? { label: fallback.label, url }
    : fallback;

export const LIST_LIMIT = 100;

/** Cuts a long list and says how much was left out. */
export function capped<T>(facts: T[], note?: string): { facts: T[]; note?: string } {
  const cut = facts.length - LIST_LIMIT;
  const text = [cut > 0 ? `${cut} more not shown.` : "", note ?? ""].filter(Boolean).join(" ");
  return { facts: facts.slice(0, LIST_LIMIT), ...(text ? { note: text } : {}) };
}

/** A cut list with nothing in it is unknown, not empty. */
export function listed(facts: Fact[], cut: boolean) {
  const note = cut ? "The list was cut, so this is incomplete." : undefined;
  const result = capped(facts, note);
  return cut && facts.length === 0 ? { ...result, status: "unknown" as const } : result;
}

/** Builds a section from a read. A failed read is unknown, never empty. */
export async function section(
  id: string,
  title: string,
  read: () => Promise<Fact[] | { facts: Fact[]; status?: Section["status"]; note?: string }>,
): Promise<Section> {
  try {
    const result = await read();
    const value = Array.isArray(result) ? { facts: result } : result;
    const status = value.status ?? (value.facts.length > 0 ? "known" : "none");
    return { id, title, status, facts: value.facts, ...(value.note ? { note: value.note } : {}) };
  } catch (error) {
    const kind = error instanceof Error && error.name === "ReadError" ? error.message : "could not be derived";
    return { id, title, status: "unknown", facts: [], note: kind };
  }
}

export function renderReport(report: Report): string {
  const lines = [`# ${report.kind}: ${report.repository} ${report.subject}`, ""];
  if (report.headSha) lines.push(`Head \`${report.headSha}\`${report.baseSha ? `, base \`${report.baseSha}\`` : ""}`, "");
  for (const s of report.sections) {
    lines.push(`## ${s.title}`, "");
    if (s.status === "unknown") lines.push(`Unknown${s.note ? ` (${s.note})` : ""}.`);
    else if (s.status === "none" && s.facts.length === 0) lines.push(s.note ? `None found. ${s.note}` : "None found.");
    for (const fact of s.facts) {
      // Labels can hold file names, so nothing in them may be Markdown.
      const links = fact.evidence.map((e) => `[${e.label.replace(/[^A-Za-z0-9 #._/:-]/g, "_")}](${e.url})`);
      lines.push(`- ${fact.text} (${links.join(", ")})`);
    }
    if (s.status === "known" && s.note) lines.push("", s.note);
    lines.push("");
  }
  return lines.join("\n");
}
