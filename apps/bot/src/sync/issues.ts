// What a synced issue looks like. Finding text comes from an outside service and
// is treated as data: it cannot add markers, mentions, HTML or links.
import { createHash } from "node:crypto";
import type { DryRunReport } from "../codacy/report.ts";
import type { ExistingIssue, IssueDraft } from "../github/issue-sink.ts";

export type ReportFinding = DryRunReport["findings"][number];

export const LABEL_BOT = "rinavi-bot";
export const LABEL_SOURCE = "source:codacy";
export const STATUS_OPEN = "bot-status:open";
export const STATUS_RESOLVED = "bot-status:resolved";

const BEGIN = "<!-- rinavi-bot:begin -->";
const END = "<!-- rinavi-bot:end -->";
const MARKER = /<!-- rinavi-bot:finding=(v1:[0-9a-f]{64}) -->/;
const META = /<!-- rinavi-bot:meta=([0-9a-f]{64}) -->/;

export const markerFor = (fingerprint: string): string => `<!-- rinavi-bot:finding=${fingerprint} -->`;
export const fingerprintOf = (body: string): string | null => MARKER.exec(body)?.[1] ?? null;
export const metaOf = (body: string): string | null => META.exec(body)?.[1] ?? null;

/** Only the Bot's own App may claim a finding: anyone can type a marker. */
export const isOwnIssue = (issue: ExistingIssue, botLogin: string): boolean =>
  !issue.isPullRequest && issue.authorType === "Bot" && issue.authorLogin === botLogin;

const safe = (text: string, max = 200): string =>
  text
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/[<>`[\]|]/g, "")
    .replace(/:\/\//g, ": //")
    .replaceAll("@", "@\u200b")
    // No issue references and no bare links.
    .replaceAll("#", "#\u200b")
    .replace(/GH-/gi, "GH-\u200b")
    .replace(/www\./gi, "www\u200b.")
    .slice(0, max);

export const isManagedLabel = (label: string): boolean =>
  label === LABEL_BOT || label === LABEL_SOURCE || label.startsWith("severity:") || label.startsWith("bot-status:");

export const labelsFor = (finding: ReportFinding, status: string, existing: readonly string[] = []): string[] => [
  ...existing.filter((l) => !isManagedLabel(l)),
  LABEL_BOT,
  LABEL_SOURCE,
  `severity:${finding.severity}`,
  status,
];

export const metaFor = (f: ReportFinding): string =>
  createHash("sha256")
    .update(JSON.stringify([f.title, f.severity, f.priority, f.ruleId, f.tool, f.category, f.path, f.line]))
    .digest("hex");

export function renderIssue(
  finding: ReportFinding,
  repository: string,
  firstSynced: string,
): Omit<IssueDraft, "labels"> {
  const location = `${safe(finding.path)}:${finding.line}`;
  const code = finding.evidenceUrl ? ` [Code at the analysed commit](${finding.evidenceUrl}).` : "";
  const body = [
    BEGIN,
    markerFor(finding.fingerprint),
    `<!-- rinavi-bot:meta=${metaFor(finding)} -->`,
    `**Source:** Codacy (${safe(finding.tool)})`,
    `**Rule:** \`${safe(finding.ruleId)}\``,
    `**Severity:** ${finding.severity} (${finding.priority})`,
    `**Location:** \`${location}\``,
    "",
    `Codacy reports a ${safe(finding.category)} finding from the rule "${safe(finding.title)}" at this location.`,
    "",
    // Codacy returns no address for a single issue.
    `**Upstream:** [Codacy dashboard](https://app.codacy.com/gh/${repository}).${code}`,
    `**First seen / last seen:** not provided by Codacy. First synced by the Bot: ${firstSynced}.`,
    `**Fingerprint:** \`${finding.fingerprint}\``,
    "",
    "_Maintained by RINAVI Bot. Edits inside this block are overwritten._",
    END,
  ].join("\n");
  return { title: `[Codacy][${finding.severity}] ${safe(finding.title, 120)}: ${location}`.slice(0, 250), body };
}

export const locationPathIn = (body: string): string =>
  /\*\*Location:\*\* `([^`]*):\d+`/.exec(body)?.[1] ?? "";

export const firstSyncedIn = (body: string): string | null =>
  /First synced by the Bot: (\d{4}-\d{2}-\d{2})/.exec(body)?.[1] ?? null;

/** Replaces the Bot's block and keeps whatever people wrote around it. */
export function mergeBody(existing: string, block: string): string {
  const start = existing.indexOf(BEGIN);
  const end = existing.indexOf(END);
  if (start < 0 || end < start) return existing ? `${block}\n\n${existing}` : block;
  return existing.slice(0, start) + block + existing.slice(end + END.length);
}
