// One view of the alerts other tools already raise. It scans nothing, keeps
// each source's severity and state, and dismisses nothing. A scanner that did
// not fully report is named as such and never read as an empty result.
import type { AuditReader, CodeAlert, DependencyAlert, Listed } from "../github/reader.ts";
import { capped, type Evidence, type Fact, link, quote, type Report, type Section, trusted } from "../intel/facts.ts";
import type { SourceFinding } from "../findings/source.ts";

export const BUCKETS = ["critical", "high", "medium", "low", "unknown"] as const;
export type Bucket = (typeof BUCKETS)[number];
export type ScannerStatus = "reported" | "partial" | "stale" | "not_run" | "not_configured" | "not_read" | "unknown";

export interface Alert {
  id: string;
  tool: string;
  /** Exactly what the source said. */
  sourceSeverity: string;
  sourceState: string;
  /** For ordering only. */
  bucket: Bucket;
  title: string;
  location: string;
  firstSeen: string | null;
  evidence: Evidence[];
}

export interface Codacy {
  status: ScannerStatus;
  note?: string;
  findings?: SourceFinding[];
}

export interface SecurityInput {
  reader: AuditReader;
  repository: string;
  branch: string;
  /** The text of the branch's workflow files. */
  workflows: string[];
  codacy: Codacy;
  now: Date;
}

interface Scanner {
  name: string;
  status: ScannerStatus;
  note: string;
}

const CODE_TOOLS: Array<[string, RegExp]> = [
  ["CodeQL", /github\/codeql-action/],
  ["Scorecard", /ossf\/scorecard-action/],
  ["zizmor", /\bzizmor(-action)?\b/],
];
const WORDS: Record<string, Bucket> = { critical: "critical", high: "high", medium: "medium", low: "low" };
// Used only when a code scanning rule has no security severity.
const RULE_LEVELS: Record<string, Bucket> = { error: "high", warning: "medium", note: "low" };
const own = <T>(map: Record<string, T>, key: string): T | undefined => (Object.hasOwn(map, key) ? map[key] : undefined);

const read = async <T>(call: () => Promise<Listed<T>>): Promise<Listed<T> | null> => {
  try {
    return await call();
  } catch {
    return null;
  }
};

function fromCode(repository: string, a: CodeAlert): Alert {
  const page = link(repository, `security/code-scanning/${a.number}`, "alert");
  const evidence = [trusted(repository, a.url, page)];
  if (/^https:\/\/(codeql\.github\.com|docs\.zizmor\.sh|github\.com\/ossf\/scorecard)\/[A-Za-z0-9/_.#-]*$/.test(a.help)) {
    evidence.push({ label: "remediation", url: a.help });
  }
  return {
    // The name comes from the uploaded results, so only known ones reach the ID.
    id: `${CODE_TOOLS.find(([name]) => name === a.tool)?.[0].toLowerCase() ?? "code-scanning"}:${a.number}`,
    tool: a.tool,
    sourceSeverity: a.securitySeverity || a.severity || "none given",
    sourceState: a.state,
    bucket: own(WORDS, a.securitySeverity) ?? (a.securitySeverity ? "unknown" : own(RULE_LEVELS, a.severity) ?? "unknown"),
    title: `${quote(a.ruleId, 80)} ${quote(a.title, 120)}`,
    location: a.path ? `${quote(a.path, 120)}${a.line ? ` line ${a.line}` : ""}` : "no file",
    firstSeen: a.createdAt,
    evidence,
  };
}

export const advisoryLink = (ghsa: string): Evidence[] =>
  /^GHSA(-[a-z0-9]{4}){3}$/.test(ghsa) ? [{ label: "advisory", url: `https://github.com/advisories/${ghsa}` }] : [];

function fromDependency(repository: string, a: DependencyAlert): Alert {
  const page = link(repository, `security/dependabot/${a.number}`, "alert");
  return {
    id: `dependabot:${a.number}`,
    tool: "Dependabot alerts",
    sourceSeverity: a.severity || "none given",
    sourceState: a.state,
    bucket: own(WORDS, a.severity) ?? "unknown",
    title: `${quote(a.package, 80)}: ${quote(a.summary, 120)}${a.patched ? `, patched in ${quote(a.patched, 40)}` : ""}`,
    location: quote(a.manifest, 120),
    firstSeen: a.createdAt,
    evidence: [trusted(repository, a.url, page), ...advisoryLink(a.ghsaId)],
  };
}

// The Codacy source maps its labels one to one, so the label can be restored.
const CODACY_LABEL: Record<string, string> = { critical: "Error", high: "High", medium: "Warning", low: "Info" };

function fromCodacy(repository: string, f: SourceFinding): Alert {
  return {
    id: `codacy:${f.stableId ?? f.finding.fingerprint}`,
    tool: "Codacy",
    sourceSeverity: CODACY_LABEL[f.finding.severity] ?? "unknown",
    sourceState: f.status,
    bucket: own(WORDS, f.finding.severity) ?? "unknown",
    title: `${quote(f.finding.ruleId, 80)} ${quote(f.finding.title, 120)}`,
    location: `${quote(f.path, 120)} line ${f.line}`,
    firstSeen: null,
    evidence: f.finding.evidence.length
      ? f.finding.evidence.map((e) => ({ label: "file", url: e.url }))
      : [link(repository, "", "repository")],
  };
}

/** One entry per ID. Differing severities are all kept and the highest sorts. */
function merge(alerts: Alert[]): Alert[] {
  const byId = new Map<string, Alert & { seen: Set<string> }>();
  for (const alert of alerts) {
    const known = byId.get(alert.id);
    if (!known) {
      byId.set(alert.id, { ...alert, seen: new Set([alert.sourceSeverity]) });
      continue;
    }
    known.seen.add(alert.sourceSeverity);
    if (BUCKETS.indexOf(alert.bucket) < BUCKETS.indexOf(known.bucket)) known.bucket = alert.bucket;
  }
  return [...byId.values()].map(({ seen, ...alert }) => ({
    ...alert,
    sourceSeverity: seen.size > 1 ? `conflicting: ${[...seen].join(", ")}` : alert.sourceSeverity,
  }));
}

export async function buildSecurityReport(input: SecurityInput): Promise<Report & { alerts: Alert[] }> {
  const { reader, repository, branch } = input;
  const [analyses, code, dependency, branches] = await Promise.all([
    read(() => reader.listAnalyses(branch)),
    read(() => reader.listCodeAlerts(branch)),
    read(() => reader.listDependabotAlerts()),
    reader.listBranches().catch(() => null),
  ]);
  const head = branches?.find((b) => b.name === branch)?.sha ?? null;

  const codeScanner = ([name, configured]: [string, RegExp]): Scanner => {
    const setUp = input.workflows.some((w) => configured.test(w));
    const runs = (analyses?.items ?? []).filter((a) => a.tool === name);
    const latest = [...new Map(runs.map((a) => [a.category, a] as const).reverse()).values()];
    const found = (status: ScannerStatus, note: string) => ({ name, status, note });
    if (runs.length === 0) {
      // Results can be uploaded without a workflow here, so look before deciding.
      if (analyses === null) return found("unknown", "analyses could not be read");
      if (!setUp && name !== "CodeQL") return found("not_configured", `no workflow on ${branch} runs it`);
      if (analyses.truncated) return found("unknown", "no analysis in the part that was read");
      return setUp
        ? found("not_run", "set up, but no analysis on this branch")
        : found("not_configured", "no workflow and no analysis");
    }
    if (code === null) return found("unknown", "alerts could not be read");
    if (head === null) return found("unknown", "the branch head could not be read, so freshness is unknown");
    if (latest.some((a) => a.commitSha !== head)) return found("stale", "an analysis is not of the branch head");
    if (latest.some((a) => a.error) || code.truncated) return found("partial", "an analysis error or a cut list");
    return found("reported", "analysis of the branch head");
  };

  const scanners: Scanner[] = [
    ...CODE_TOOLS.map(codeScanner),
    dependency === null
      ? { name: "Dependabot alerts", status: "unknown", note: "not readable: no permission, or alerts are off" }
      : {
          name: "Dependabot alerts",
          status: dependency.truncated ? "partial" : "reported",
          note: dependency.truncated ? "a cut list" : "open alerts",
        },
    { name: "Codacy", status: input.codacy.status, note: input.codacy.note ?? "" },
    { name: "Secret scanning", status: "not_read", note: "the Bot never reads secret alerts" },
  ];

  const alerts = merge([
    ...(code?.items ?? []).map((a) => fromCode(repository, a)),
    ...(dependency?.items ?? []).map((a) => fromDependency(repository, a)),
    ...(input.codacy.findings ?? []).map((f) => fromCodacy(repository, f)),
  ]);

  const gaps = scanners.filter((s) => s.status !== "reported");
  const names = (list: Scanner[]) => list.map((s) => s.name).join(", ");
  const security = link(repository, "security", "security tab");
  const coverage: Section = {
    id: "coverage",
    title: "Scanner coverage",
    status: "known",
    facts: scanners.map((s) => ({
      text: `${s.name}: ${s.status.replaceAll("_", " ")}${s.note ? ` (${s.note})` : ""}`,
      evidence: [security],
    })),
    note: gaps.length ? `Coverage is incomplete; not covered: ${names(gaps)}.` : "Every listed scanner reported.",
  };

  const age = (at: string | null): string => {
    const days = Math.floor((input.now.getTime() - Date.parse(at ?? "")) / 86_400_000);
    return Number.isFinite(days) && days >= 0 ? `first seen ${days} days ago` : "first seen unknown";
  };
  const groups: Section[] = BUCKETS.map((bucket) => {
    const facts: Fact[] = alerts
      .filter((a) => a.bucket === bucket)
      .map((a) => ({
        text:
          `${a.id} (${quote(a.tool, 60)}), source severity: ${quote(a.sourceSeverity, 80)}, state: ${quote(a.sourceState, 30)}, ` +
          `${age(a.firstSeen)}: ${a.title} in ${a.location}`,
        evidence: a.evidence,
      }));
    const cut = capped(facts, gaps.length ? `Not covered: ${names(gaps)}.` : undefined);
    // With any scanner missing, an empty list is not "none".
    const status = facts.length ? "known" : gaps.length ? "unknown" : "none";
    const note = facts.length ? cut.note : `No open alerts in what was read. ${cut.note ?? ""}`.trim();
    return {
      id: bucket,
      title: `${bucket[0]!.toUpperCase()}${bucket.slice(1)}`,
      status,
      facts: cut.facts,
      ...(note ? { note } : {}),
    };
  });

  return {
    schemaVersion: 1,
    kind: "security",
    repository,
    subject: branch,
    baseSha: null,
    headSha: head,
    sections: [coverage, ...groups],
    alerts,
  };
}
