// A synthetic repository behind the reader interface. No network.
import { ReadError, type PullRequest, type RepositoryReader } from "../../src/github/reader.ts";

export const REPO = "fixture-owner/synthetic-repo";
export const sha = (c: string): string => c.repeat(40);

export const pr = (number: number, over: Partial<PullRequest> = {}): PullRequest => ({
  number,
  title: `Change ${number}`,
  body: "## Summary\n\nAdds a thing.\n",
  state: "open",
  draft: false,
  baseRef: "main",
  baseSha: sha("b"),
  headRef: `feat/${number}`,
  headSha: sha("a"),
  headRepository: REPO,
  defaultBranch: "main",
  changedFiles: 1,
  ...over,
});

export interface World {
  pulls: PullRequest[];
  files: Array<{ path: string; status: string; previousPath?: string }>;
  commits: Array<{ sha: string; message: string }>;
  reviews: Array<{ author: string; state: string; url: string }>;
  threads: Array<{ resolved: boolean; outdated: boolean; path: string; line: number | null; url: string }>;
  checks: Array<{ name: string; status: string; conclusion: string | null; url: string }>;
  statuses: Array<{ name: string; state: string; url: string }>;
  runs: Array<{ id: number; name: string; status: string; conclusion: string | null; headSha: string; url: string }>;
  jobs: Array<{
    id: number; name: string; status: string; conclusion: string | null; url: string;
    steps: Array<{ number: number; name: string; conclusion: string | null; startedAt: string | null; completedAt: string | null }>;
  }>;
  logs: Record<number, { text: string; truncated: boolean }>;
  required: string[];
  behind: number;
  failing: string[];
}

export const url = (path: string): string => `https://github.com/${REPO}/${path}`;
export const check = (name: string, status: string, conclusion: string | null = null) => ({
  name, status, conclusion, url: url(`runs/${name}`),
});

export function world(over: Partial<World> = {}): World {
  return {
    pulls: [pr(1)],
    files: [{ path: "backend/app/api/drafts.py", status: "modified" }],
    commits: [{ sha: sha("a"), message: "feat: add a thing" }],
    reviews: [],
    threads: [],
    checks: [check("web", "completed", "success")],
    statuses: [],
    runs: [],
    jobs: [],
    logs: {},
    required: ["web"],
    behind: 0,
    failing: [],
    ...over,
  };
}

export function fakeReader(data: World): RepositoryReader {
  const read = async <T>(name: string, value: () => T): Promise<T> => {
    if (data.failing.includes(name)) throw new ReadError("failed");
    return structuredClone(value());
  };
  const found = <T>(value: T | undefined): T => {
    if (value === undefined) throw new ReadError("not_found");
    return value;
  };
  return {
    getPullRequest: (n) => read("pull", () => found(data.pulls.find((p) => p.number === n))),
    listOpenPullRequests: () => read("pulls", () => data.pulls.filter((p) => p.state === "open")),
    listFiles: () => read("files", () => data.files),
    listCommits: () => read("commits", () => data.commits),
    listReviews: () => read("reviews", () => data.reviews),
    listReviewThreads: () => read("threads", () => data.threads),
    listCheckRuns: () => read("checks", () => data.checks),
    listStatuses: () => read("statuses", () => data.statuses),
    listWorkflowRuns: () => read("runs", () => data.runs),
    getWorkflowRun: (id) => read("run", () => found(data.runs.find((r) => r.id === id))),
    listJobs: () => read("jobs", () => data.jobs),
    getJobLog: (id) => read("log", () => found(data.logs[id])),
    requiredChecks: () => read("required", () => data.required),
    compare: () => read("compare", () => ({ behindBy: data.behind, aheadBy: 1 })),
    listTree: () => read("tree", () => []),
  };
}
