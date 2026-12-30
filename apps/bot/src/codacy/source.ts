// Turns Codacy's default-branch issues into findings. Anything that cannot be
// shown to be whole and current is reported as a reason, never assumed.
import { redactText } from "../audit/redact.ts";
import type { Severity } from "../domain/models.ts";
import { buildEvidence, isCommitSha } from "../evidence/evidence.ts";
import { fingerprintFinding } from "../findings/fingerprint.ts";
import { priorityFor } from "../findings/priority.ts";
import type { FindingSource, SourceFinding, SourceRequest } from "../findings/source.ts";
import { type CodacyApi, CodacyError } from "./client.ts";

const MAX_PAGES = 1000;

// Codacy's OpenAPI text: Info is Minor, Warning Medium, High High, Error Critical.
const SEVERITY = new Map<string, Severity>([
  ["Error", "critical"],
  ["High", "high"],
  ["Warning", "medium"],
  ["Info", "low"],
]);

type Obj = Record<string, unknown>;
const obj = (value: unknown): Obj =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Obj) : {};
const text = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);
const clean = (value: string): string => redactText(value).slice(0, 200);
const time = (value: unknown): number => (typeof value === "string" ? Date.parse(value) : Number.NaN);
const bump = (counts: Record<string, number>, key: string): void => {
  counts[key] = (counts[key] ?? 0) + 1;
};
const errorReason = (error: unknown): string => {
  if (!(error instanceof CodacyError)) throw error;
  return error.kind === "rate_limited" ? "rate_limited" : "api_error";
};

interface Scan {
  analysedCommit: string | null;
  /** Changes if Codacy analyses again. */
  stamp: string;
  reasons: string[];
}

async function readScan(api: CodacyApi, request: SourceRequest): Promise<Scan> {
  let data: Obj;
  try {
    data = obj(obj(await api.getRepository(request.branch))["data"]);
  } catch (error) {
    return { analysedCommit: null, stamp: "error", reasons: [errorReason(error)] };
  }
  const branch = obj(data["selectedBranch"]);
  const commit = obj(data["lastAnalysedCommit"]);
  const analysedCommit = isCommitSha(commit["sha"]) ? commit["sha"] : null;
  const reasons: string[] = [];
  if (branch["name"] !== request.branch || branch["isDefault"] !== true) reasons.push("branch_not_default");
  if (analysedCommit === null) {
    reasons.push("scan_missing");
  } else {
    // The same test Codacy's own CLI uses for "being analysed", made stricter:
    // a time that is missing or unreadable is not a finished scan.
    if (!(time(commit["startedAnalysis"]) <= time(commit["endedAnalysis"]))) reasons.push("scan_in_progress");
    if (analysedCommit !== request.headSha) reasons.push("scan_stale");
  }
  const stamp = JSON.stringify([analysedCommit, commit["startedAnalysis"], commit["endedAnalysis"]]);
  return { analysedCommit, stamp, reasons };
}

interface Pages {
  records: unknown[];
  pages: number;
  total: number | null;
  reasons: string[];
}

async function readPages(fetchPage: (cursor?: string) => Promise<unknown>): Promise<Pages> {
  const result: Pages = { records: [], pages: 0, total: null, reasons: [] };
  const seen = new Set<string>();
  let cursor: string | undefined;
  do {
    let body: Obj;
    try {
      body = obj(await fetchPage(cursor));
    } catch (error) {
      result.reasons.push(errorReason(error));
      return result;
    }
    const data = body["data"];
    if (!Array.isArray(data)) {
      result.reasons.push("api_error");
      return result;
    }
    result.records.push(...data);
    result.pages += 1;
    const pagination = obj(body["pagination"]);
    if (result.pages === 1 && typeof pagination["total"] === "number") result.total = pagination["total"];
    cursor = text(pagination["cursor"]) ?? undefined;
    if (cursor !== undefined) {
      if (seen.has(cursor) || result.pages >= MAX_PAGES) {
        result.reasons.push("pagination_incomplete");
        return result;
      }
      seen.add(cursor);
    }
  } while (cursor !== undefined);
  if (result.total !== null && result.total !== result.records.length) result.reasons.push("total_mismatch");
  return result;
}

type Normalised = { item: SourceFinding } | { skipped: string } | { unsupported: string };

function normalise(record: unknown, request: SourceRequest, commit: string | null, ignored: Set<string>): Normalised {
  if (typeof record !== "object" || record === null || Array.isArray(record)) return { unsupported: "record" };
  const issue = record as Obj;
  // Pull-request endpoints wrap issues with a delta. They are never called; this
  // catches such a record if one ever appears in the branch search.
  if ("deltaType" in issue || "commitIssue" in issue || "pullRequestNumber" in issue) {
    return { skipped: "pull_request_only" };
  }
  if ("ignoredTimestamp" in issue || ignored.has(String(issue["issueId"]))) return { skipped: "ignored" };
  if ("branchName" in issue && issue["branchName"] !== request.branch) return { skipped: "other_branch" };

  const pattern = obj(issue["patternInfo"]);
  const tool = obj(issue["toolInfo"]);
  const patternId = text(pattern["id"]);
  const toolId = text(tool["uuid"]);
  if (patternId === null || toolId === null) return { unsupported: "rule" };
  const severity = SEVERITY.get(String(pattern["severityLevel"]));
  if (severity === undefined) return { unsupported: "severity" };
  const path = text(issue["filePath"]);
  const line = issue["lineNumber"];
  if (path === null || typeof line !== "number" || !Number.isInteger(line) || line < 1) {
    return { unsupported: "location" };
  }
  let url: string | null = null;
  try {
    const at = { repository: request.repository, commitSha: commit ?? request.headSha, path };
    url = buildEvidence({ ...at, startLine: line, endLine: line }).url;
  } catch {
    return { unsupported: "location" };
  }

  // resultDataId is documented as the stable ID. A value too large to survive
  // JSON parsing exactly is treated as missing.
  const stableId = Number.isSafeInteger(issue["resultDataId"]) ? String(issue["resultDataId"]) : null;
  const fingerprint = fingerprintFinding(
    stableId === null
      ? { source: "codacy", ruleId: `${toolId}/${patternId}`, path, anchor: `line:${line}` }
      : { source: "codacy", ruleId: "", path: "", anchor: `result:${stableId}` },
  );
  const introduced = obj(issue["commitInfo"]);
  const introducedSha = isCommitSha(introduced["sha"]) ? introduced["sha"] : null;
  const evidence =
    commit === null || redactText(path) !== path
      ? []
      : [{ repository: request.repository, commitSha: commit, path, startLine: line, endLine: line, url }];
  return {
    item: {
      finding: {
        fingerprint,
        source: "codacy",
        ruleId: clean(patternId),
        title: clean(text(pattern["title"]) ?? patternId),
        severity,
        priority: priorityFor(severity),
        evidence,
      },
      stableId,
      tool: clean(text(tool["name"]) ?? toolId),
      category: clean(text(pattern["category"]) ?? "unknown"),
      path: clean(path),
      line,
      status: "open",
      introducedSha,
      introducedAt: Number.isNaN(time(introduced["timestamp"])) ? null : new Date(time(introduced["timestamp"])).toISOString(),
    },
  };
}

const byKey = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function createCodacySource(api: CodacyApi): FindingSource {
  return {
    async collect(request) {
      const before = await readScan(api, request);
      const ignoredPages = await readPages((cursor) => api.searchIgnoredIssues(request.branch, cursor));
      const issues = await readPages((cursor) => api.searchIssues(request.branch, cursor));
      const after = await readScan(api, request);

      const reasons = new Set([...before.reasons, ...ignoredPages.reasons, ...issues.reasons, ...after.reasons]);
      if (before.stamp !== after.stamp) reasons.add("scan_changed_during_fetch");

      const ignored = new Set(ignoredPages.records.map((r) => String(obj(r)["issueId"])));
      const skipped: Record<string, number> = {};
      const unsupported: Record<string, number> = {};
      const unique = new Map<string, SourceFinding>();
      let duplicates = 0;
      for (const record of issues.records) {
        const result = normalise(record, request, before.analysedCommit, ignored);
        if ("skipped" in result) bump(skipped, result.skipped);
        else if ("unsupported" in result) bump(unsupported, result.unsupported);
        else {
          const key = result.item.finding.fingerprint;
          const kept = unique.get(key);
          if (kept === undefined) unique.set(key, result.item);
          else {
            duplicates += 1;
            const [a, b] = [JSON.stringify(kept), JSON.stringify(result.item)];
            if (a !== b) reasons.add("conflicting_duplicates");
            // Keep the same one whatever order the pages arrive in.
            if (b < a) unique.set(key, result.item);
          }
        }
      }
      if (Object.keys(unsupported).length > 0) reasons.add("unsupported_records");

      const findings = [...unique.values()].sort(
        (a, b) =>
          byKey(a.finding.priority, b.finding.priority) || byKey(a.finding.fingerprint, b.finding.fingerprint),
      );
      const paged = !["api_error", "rate_limited", "pagination_incomplete", "total_mismatch"].some((r) =>
        issues.reasons.includes(r),
      );
      return {
        source: "codacy",
        ...request,
        analysedCommit: before.analysedCommit,
        reasons: [...reasons].sort(byKey),
        pagination: { complete: paged, pages: issues.pages, reportedTotal: issues.total },
        fetched: issues.records.length,
        duplicates,
        skipped,
        unsupported,
        findings,
      };
    },
  };
}
