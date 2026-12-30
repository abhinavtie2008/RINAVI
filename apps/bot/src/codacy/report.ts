// The dry-run report: identifying metadata only. No issue message, source line,
// suggestion or author detail is copied, and nothing here is timestamped.
import { SEVERITIES } from "../domain/models.ts";
import type { SourceResult } from "../findings/source.ts";

const sortKeys = (counts: Record<string, number>): Record<string, number> =>
  Object.fromEntries(Object.entries(counts).sort(([a], [b]) => (a < b ? -1 : 1)));
const sum = (counts: Record<string, number>): number => Object.values(counts).reduce((a, b) => a + b, 0);

export function buildDryRunReport(result: SourceResult, options: { synthetic: boolean }) {
  const complete = result.reasons.length === 0;
  const unique = result.findings.length;
  return {
    schemaVersion: 1,
    kind: "codacy-dry-run",
    dryRun: true,
    importAuthorised: false,
    synthetic: options.synthetic,
    repository: result.repository,
    branch: result.branch,
    headSha: result.headSha,
    analysedCommit: result.analysedCommit,
    completeness: complete ? "complete" : "uncertain",
    reasons: result.reasons,
    counts: {
      fetched: result.fetched,
      eligible: unique + result.duplicates,
      unique,
      duplicates: result.duplicates,
      skipped: { total: sum(result.skipped), byReason: sortKeys(result.skipped) },
      unsupported: { total: sum(result.unsupported), byReason: sortKeys(result.unsupported) },
      uncertain: complete ? 0 : unique,
      // null, not 0, until the dry run has read the issue list.
      existingGitHubMatches: null as number | null,
    },
    pagination: result.pagination,
    bySeverity: Object.fromEntries(
      SEVERITIES.map((s) => [s, result.findings.filter((f) => f.finding.severity === s).length]),
    ),
    findings: result.findings.map((f) => ({
      fingerprint: f.finding.fingerprint,
      stableId: f.stableId,
      ruleId: f.finding.ruleId,
      title: f.finding.title,
      tool: f.tool,
      category: f.category,
      severity: f.finding.severity,
      priority: f.finding.priority,
      path: f.path,
      line: f.line,
      status: f.status,
      evidenceUrl: f.finding.evidence[0]?.url ?? null,
      introducedSha: f.introducedSha,
      introducedAt: f.introducedAt,
      firstSeen: null,
      lastSeen: null,
    })),
  };
}

export type DryRunReport = ReturnType<typeof buildDryRunReport>;

/** Counts only, so it is safe to show where the findings themselves are not. */
export function renderMarkdown(report: DryRunReport): string {
  const c = report.counts;
  const rows: Array<[string, string | number]> = [
    ["Fetched", c.fetched],
    ["Eligible active default-branch", c.eligible],
    ["Unique", c.unique],
    ["Duplicates", c.duplicates],
    ["Skipped", c.skipped.total],
    ["Unsupported", c.unsupported.total],
    ["Uncertain", c.uncertain],
    ["Existing GitHub matches", c.existingGitHubMatches ?? "not available"],
    ["Pagination complete", report.pagination.complete ? "yes" : "no"],
    ["Pages", report.pagination.pages],
  ];
  return [
    "# Codacy findings: Dry run",
    "",
    ...(report.synthetic ? ["Synthetic fixture data, not real findings.", ""] : []),
    `Result: **${report.completeness}**${report.reasons.length ? ` (${report.reasons.join(", ")})` : ""}`,
    "",
    "| Measure | Count |",
    "| --- | --- |",
    ...rows.map(([name, value]) => `| ${name} | ${value} |`),
    "",
    `By severity: ${Object.entries(report.bySeverity).map(([s, n]) => `${s} ${n}`).join(", ")}`,
    "",
    "Nothing was created or changed. No import is authorised by this report.",
    "",
  ].join("\n");
}
