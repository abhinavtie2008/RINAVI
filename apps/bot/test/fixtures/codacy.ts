// Synthetic Codacy responses, shaped like the v3 OpenAPI definitions.
import type { CodacyApi } from "../../src/codacy/client.ts";
import { CodacyError } from "../../src/codacy/client.ts";

export const HEAD = "a".repeat(40);
export const OLD = "b".repeat(40);

export const issue = (id: number, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  issueId: `issue-${id}`,
  resultDataId: id,
  filePath: `src/file${id}.ts`,
  lineNumber: id,
  message: "SENSITIVE-MESSAGE",
  lineText: "const leaked = 'SENSITIVE-SOURCE';",
  suggestion: "SENSITIVE-SUGGESTION",
  language: "TypeScript",
  patternInfo: { id: "rule-a", title: "Rule A", category: "Security", severityLevel: "Error" },
  toolInfo: { uuid: "tool-1", name: "Tool" },
  commitInfo: { sha: OLD, commiter: "person@example.invalid", timestamp: "2026-01-01T00:00:00Z" },
  ...over,
});

export const scan = (over: Record<string, unknown> = {}, branch: Record<string, unknown> = {}) => ({
  data: {
    selectedBranch: { name: "main", isDefault: true, ...branch },
    lastAnalysedCommit: {
      sha: HEAD,
      startedAnalysis: "2026-02-01T00:00:00Z",
      endedAnalysis: "2026-02-01T00:05:00Z",
      ...over,
    },
  },
});

export const page = (data: unknown[], cursor?: string, total?: number) => ({
  data,
  pagination: { ...(cursor ? { cursor } : {}), ...(total === undefined ? {} : { total }) },
});

export interface Scenario {
  scans?: unknown[];
  pages?: unknown[];
  ignored?: unknown[];
}

const failIfError = (value: unknown): unknown => {
  if (value instanceof CodacyError) throw value;
  return value;
};

/** Pages are chained by cursors "1", "2", ...; a CodacyError entry is thrown. */
export function fakeApi(scenario: Scenario): CodacyApi {
  const scans = scenario.scans ?? [scan()];
  const pages = scenario.pages ?? [page([])];
  const ignored = scenario.ignored ?? [page([])];
  let scanCalls = 0;
  return {
    getRepository: async () => failIfError(scans[Math.min(scanCalls++, scans.length - 1)]),
    searchIssues: async (_branch, cursor) => failIfError(pages[Number(cursor ?? 0)]),
    searchIgnoredIssues: async (_branch, cursor) => failIfError(ignored[Number(cursor ?? 0)]),
  };
}
