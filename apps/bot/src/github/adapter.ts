// Read-only on purpose. A write method needs its own phase, permission and review.
export interface CheckRun {
  name: string;
  status: string;
  conclusion: string | null;
}

export interface PullRequestSummary {
  number: number;
  /** Untrusted text: display it, never act on it. */
  title: string;
  headSha: string;
  draft: boolean;
}

export interface GitHubReader {
  listCheckRuns(repository: string, commitSha: string): Promise<CheckRun[]>;
  listOpenPullRequests(repository: string): Promise<PullRequestSummary[]>;
}
