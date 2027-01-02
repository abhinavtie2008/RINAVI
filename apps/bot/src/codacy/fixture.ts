// A small synthetic Codacy answer for offline runs. None of it is real.
import type { CodacyApi } from "./client.ts";

export const FIXTURE_REQUEST = {
  repository: "fixture-owner/synthetic-repo",
  branch: "main",
  headSha: "0123456789abcdef0123456789abcdef01234567",
};

const issue = (id: number, severityLevel: string) => ({
  issueId: `fixture-${id}`,
  resultDataId: id,
  filePath: `src/example${id}.ts`,
  lineNumber: id,
  patternInfo: { id: "sample-rule", title: "Sample rule", category: "CodeStyle", severityLevel },
  toolInfo: { uuid: "fixture-tool", name: "Fixture tool" },
});

export function createFixtureCodacyApi(): CodacyApi {
  return {
    getRepository: async () => ({
      data: {
        selectedBranch: { name: FIXTURE_REQUEST.branch, isDefault: true },
        lastAnalysedCommit: {
          sha: FIXTURE_REQUEST.headSha,
          startedAnalysis: "2026-01-01T00:00:00Z",
          endedAnalysis: "2026-01-01T00:01:00Z",
        },
      },
    }),
    searchIssues: async (_branch, cursor) =>
      cursor === undefined
        ? { data: [issue(1, "Error"), issue(2, "Warning")], pagination: { cursor: "next", total: 3 } }
        : { data: [issue(2, "Warning")], pagination: { total: 3 } },
    searchIgnoredIssues: async () => ({ data: [], pagination: { total: 0 } }),
  };
}
