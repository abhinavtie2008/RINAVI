import type { CheckRun, GitHubReader, PullRequestSummary } from "./adapter.ts";

export interface MockRepository {
  repository: string;
  checkRuns: Record<string, CheckRun[]>;
  pullRequests: PullRequestSummary[];
}

export function createMockGitHubReader(data: MockRepository): GitHubReader {
  const assertKnown = (repository: string): void => {
    if (repository !== data.repository) throw new Error("mock: unknown repository");
  };
  return {
    async listCheckRuns(repository, commitSha) {
      assertKnown(repository);
      return structuredClone(Object.hasOwn(data.checkRuns, commitSha) ? (data.checkRuns[commitSha] ?? []) : []);
    },
    async listOpenPullRequests(repository) {
      assertKnown(repository);
      return structuredClone(data.pullRequests);
    },
  };
}
