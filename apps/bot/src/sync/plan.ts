// Decides what a sync would do. Pure: it reads a report and the issue list.
import type { DryRunReport } from "../codacy/report.ts";
import type { SyncConfig } from "../config/config.ts";
import type { ExistingIssue, IssueDraft, IssuePatch } from "../github/issue-sink.ts";
import {
  fingerprintOf,
  firstSyncedIn,
  isOwnIssue,
  labelsFor,
  locationPathIn,
  mergeBody,
  metaFor,
  metaOf,
  type ReportFinding,
  renderIssue,
  STATUS_OPEN,
  STATUS_RESOLVED,
} from "./issues.ts";

export interface Change {
  patch: IssuePatch;
  /** Posted once per event, before the patch. */
  comment?: { event: "resolved" | "reopened"; text: string };
}

/** A change to an existing issue, decided again from a fresh read before writing. */
export interface PlannedChange {
  number: number;
  decide: (issue: ExistingIssue) => Change | null;
}

export interface SyncPlan {
  creates: Array<{ fingerprint: string; draft: IssueDraft }>;
  updates: PlannedChange[];
  resolutions: PlannedChange[];
  counts: {
    matched: number;
    unchanged: number;
    closedByOwner: number;
    protectedSkipped: number;
    unconfirmedAbsent: number;
    duplicateMarkers: number;
    withheldSecurity: number;
  };
}

// An allow list: a missing or new category may well be a security one.
const PUBLIC_CATEGORIES = new Set([
  "bestpractice",
  "codestyle",
  "compatibility",
  "complexity",
  "comprehensibility",
  "documentation",
  "errorprone",
  "performance",
  "unusedcode",
]);
const PROTECTED_LABEL = /compliance|legal|governance/i;
const PROTECTED_PATH =
  /compliance|legal|governance|consent|retention|privacy|^docs\/(architecture\/decisions|operations)\/|(^|\/)(SECURITY|CONTRIBUTING)\.md$|(^|\/)(LICENSE|NOTICE)$/i;

const isProtected = (issue: ExistingIssue): boolean =>
  issue.labels.some((l) => PROTECTED_LABEL.test(l)) || PROTECTED_PATH.test(locationPathIn(issue.body));
const isResolved = (issue: ExistingIssue): boolean => issue.labels.includes(STATUS_RESOLVED);
const ownerClosed = (issue: ExistingIssue): boolean => issue.state === "closed" && !isResolved(issue);

export interface PlanInput {
  report: DryRunReport;
  issues: readonly ExistingIssue[];
  config: SyncConfig;
  now: Date;
}

export function planSync({ report, issues, config, now }: PlanInput): SyncPlan {
  // An absence only means something after a complete scan of real data.
  if (report.completeness !== "complete") throw new Error("cannot plan from an uncertain report");
  if (report.synthetic) throw new Error("cannot plan from a synthetic report");

  const plan: SyncPlan = {
    creates: [],
    updates: [],
    resolutions: [],
    counts: {
      matched: 0,
      unchanged: 0,
      closedByOwner: 0,
      protectedSkipped: 0,
      unconfirmedAbsent: 0,
      duplicateMarkers: 0,
      withheldSecurity: 0,
    },
  };
  const owned = new Map<string, ExistingIssue>();
  for (const issue of [...issues].sort((a, b) => a.number - b.number)) {
    if (!isOwnIssue(issue, config.botLogin)) continue;
    const fingerprint = fingerprintOf(issue.body);
    if (fingerprint === null) continue;
    if (owned.has(fingerprint)) plan.counts.duplicateMarkers += 1;
    else owned.set(fingerprint, issue);
  }
  const stillOurs = (issue: ExistingIssue, fingerprint: string): boolean =>
    isOwnIssue(issue, config.botLogin) && fingerprintOf(issue.body) === fingerprint;
  const today = now.toISOString().slice(0, 10);

  const updateFor = (finding: ReportFinding) => (issue: ExistingIssue): Change | null => {
    if (!stillOurs(issue, finding.fingerprint) || ownerClosed(issue)) return null;
    const resolved = isResolved(issue);
    const labels = labelsFor(finding, STATUS_OPEN, issue.labels);
    const sameLabels = [...labels].sort().join() === [...issue.labels].sort().join();
    if (!resolved && sameLabels && metaOf(issue.body) === metaFor(finding)) return null;
    const next = renderIssue(finding, report.repository, firstSyncedIn(issue.body) ?? today);
    return {
      patch: {
        title: next.title,
        body: mergeBody(issue.body, next.body),
        labels,
        // Only an issue the Bot closed is ever reopened.
        ...(issue.state === "closed" ? { state: "open" as const } : {}),
      },
      ...(resolved
        ? { comment: { event: "reopened" as const, text: `Codacy reports this finding again at commit ${report.headSha}.` } }
        : {}),
    };
  };

  const resolutionFor = (fingerprint: string) => (issue: ExistingIssue): Change | null => {
    if (!stillOurs(issue, fingerprint) || issue.state === "closed" || isResolved(issue) || isProtected(issue)) {
      return null;
    }
    const close = config.resolution === "close";
    return {
      patch: {
        labels: [...issue.labels.filter((l) => l !== STATUS_OPEN), STATUS_RESOLVED],
        ...(close ? { state: "closed" as const } : {}),
      },
      comment: {
        event: "resolved",
        text:
          `A complete Codacy scan of \`${report.branch}\` at ${report.headSha} no longer lists this finding as open ` +
          `(fixed, ignored or no longer detected).${close ? " Closing." : " Left open for review."}`,
      },
    };
  };

  const present = new Set<string>();
  for (const finding of report.findings) {
    present.add(finding.fingerprint);
    const issue = owned.get(finding.fingerprint);
    if (issue) plan.counts.matched += 1;
    // The repository is public and SECURITY.md forbids public security issues.
    if (!config.publishSecurityFindings && !PUBLIC_CATEGORIES.has(finding.category.toLowerCase())) {
      plan.counts.withheldSecurity += 1;
      continue;
    }
    if (!issue) {
      const draft = renderIssue(finding, report.repository, today);
      plan.creates.push({
        fingerprint: finding.fingerprint,
        draft: { ...draft, labels: labelsFor(finding, STATUS_OPEN) },
      });
      continue;
    }
    const decide = updateFor(finding);
    if (decide(issue)) plan.updates.push({ number: issue.number, decide });
    else if (ownerClosed(issue)) plan.counts.closedByOwner += 1;
    else plan.counts.unchanged += 1;
  }

  for (const [fingerprint, issue] of owned) {
    if (present.has(fingerprint) || issue.state === "closed" || isResolved(issue)) continue;
    // Without a matching total, a short response could pass for a complete one.
    if (report.pagination.reportedTotal === null) plan.counts.unconfirmedAbsent += 1;
    else if (isProtected(issue)) plan.counts.protectedSkipped += 1;
    else plan.resolutions.push({ number: issue.number, decide: resolutionFor(fingerprint) });
  }
  return plan;
}
