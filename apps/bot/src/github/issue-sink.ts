// The only GitHub writer: issues, their labels and comments. It has no method
// for anything else. Errors carry a kind, never a response body or a token.
import { Octokit } from "@octokit/core";

export type SinkErrorKind = "rate_limited" | "rejected" | "unknown_outcome";

export class SinkError extends Error {
  readonly kind: SinkErrorKind;
  readonly retryAfterMs: number;

  constructor(kind: SinkErrorKind, retryAfterMs = 0) {
    super(`github request failed: ${kind}`);
    this.name = "SinkError";
    this.kind = kind;
    this.retryAfterMs = retryAfterMs;
  }
}

export interface IssueDraft {
  title: string;
  body: string;
  labels: string[];
}

export interface IssuePatch {
  title?: string;
  body?: string;
  labels?: string[];
  state?: "open" | "closed";
}

export interface ExistingIssue extends IssueDraft {
  number: number;
  state: "open" | "closed";
  authorLogin: string;
  authorType: string;
  isPullRequest: boolean;
}

export interface ExistingComment {
  body: string;
  authorLogin: string;
  authorType: string;
}

export interface IssueSink {
  listIssues(): Promise<ExistingIssue[]>;
  /** The newest issues only; used to look again just before a create. */
  listRecentIssues(): Promise<ExistingIssue[]>;
  getIssue(number: number): Promise<ExistingIssue>;
  listComments(number: number): Promise<ExistingComment[]>;
  ensureLabels(names: readonly string[]): Promise<void>;
  createIssue(draft: IssueDraft): Promise<number>;
  updateIssue(number: number, patch: IssuePatch): Promise<void>;
  addComment(number: number, body: string): Promise<void>;
}

export interface WorkflowRun {
  path: string;
  event: string;
  status: string;
  conclusion: string;
  headBranch: string;
  headSha: string;
  repository: string;
  headRepository: string;
  createdAt: string;
}

export interface RunReader {
  getRun(runId: string): Promise<WorkflowRun>;
}

export interface GitHubOptions {
  token: string;
  repository: string;
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
}

type Json = Record<string, unknown>;
const obj = (value: unknown): Json => (typeof value === "object" && value !== null ? (value as Json) : {});
const str = (value: unknown): string => (typeof value === "string" ? value : "");

const PER_PAGE = 100;
const MAX_PAGES = 100;

export function classify(error: unknown): SinkError {
  const { status, message, response } = obj(error);
  const headers = obj(obj(response)["headers"]);
  const retryAfter = Number(headers["retry-after"]);
  const limited =
    status === 429 ||
    (status === 403 &&
      (retryAfter > 0 || headers["x-ratelimit-remaining"] === "0" || /rate limit/i.test(str(message))));
  // GitHub asks for at least a minute when it names no delay.
  if (limited) return new SinkError("rate_limited", retryAfter > 0 ? retryAfter * 1000 : 60_000);
  // A 4xx was refused. Anything else may or may not have been carried out.
  if (typeof status === "number" && status >= 400 && status < 500) return new SinkError("rejected");
  return new SinkError("unknown_outcome");
}

function connect(options: GitHubOptions) {
  const [owner = "", repo = ""] = options.repository.split("/");
  const silent = () => {};
  const octokit = new Octokit({
    auth: options.token,
    userAgent: "rinavi-bot",
    log: { debug: silent, info: silent, warn: silent, error: silent },
    request: { redirect: "error", ...(options.fetchImpl ? { fetch: options.fetchImpl } : {}) },
  });
  return async (route: string, parameters: Json = {}): Promise<unknown> => {
    try {
      const request = { signal: AbortSignal.timeout(30_000) };
      return (await octokit.request(route, { owner, repo, ...parameters, request })).data;
    } catch (error) {
      throw classify(error);
    }
  };
}

function toIssue(value: unknown): ExistingIssue {
  const issue = obj(value);
  const user = obj(issue["user"]);
  const labels = Array.isArray(issue["labels"]) ? issue["labels"] : [];
  return {
    number: Number(issue["number"]),
    title: str(issue["title"]),
    body: str(issue["body"]),
    state: issue["state"] === "closed" ? "closed" : "open",
    labels: labels.map((l) => (typeof l === "string" ? l : str(obj(l)["name"]))),
    authorLogin: str(user["login"]),
    authorType: str(user["type"]),
    isPullRequest: issue["pull_request"] !== undefined,
  };
}

export function createIssueSink(options: GitHubOptions): IssueSink {
  const request = connect(options);
  const list = async (page: number, direction: "asc" | "desc"): Promise<ExistingIssue[]> => {
    const data = await request("GET /repos/{owner}/{repo}/issues", {
      state: "all",
      sort: "created",
      direction,
      per_page: PER_PAGE,
      page,
    });
    if (!Array.isArray(data)) throw new SinkError("unknown_outcome");
    return data.map(toIssue);
  };

  return {
    async listIssues() {
      const all: ExistingIssue[] = [];
      for (let page = 1; page <= MAX_PAGES; page += 1) {
        const batch = await list(page, "asc");
        all.push(...batch);
        if (batch.length < PER_PAGE) return all;
      }
      // A partial list would cause duplicates.
      throw new SinkError("unknown_outcome");
    },
    listRecentIssues: () => list(1, "desc"),
    async getIssue(number) {
      return toIssue(await request("GET /repos/{owner}/{repo}/issues/{issue_number}", { issue_number: number }));
    },
    async listComments(number) {
      const all: ExistingComment[] = [];
      for (let page = 1; page <= MAX_PAGES; page += 1) {
        const data = await request("GET /repos/{owner}/{repo}/issues/{issue_number}/comments", {
          issue_number: number,
          per_page: PER_PAGE,
          page,
        });
        if (!Array.isArray(data)) throw new SinkError("unknown_outcome");
        all.push(
          ...data.map((value) => {
            const comment = obj(value);
            const user = obj(comment["user"]);
            return { body: str(comment["body"]), authorLogin: str(user["login"]), authorType: str(user["type"]) };
          }),
        );
        if (data.length < PER_PAGE) return all;
      }
      throw new SinkError("unknown_outcome");
    },
    async ensureLabels(names) {
      for (const name of names) {
        try {
          await request("POST /repos/{owner}/{repo}/labels", { name, color: "ededed" });
        } catch (error) {
          // 422 is "already exists"; a real problem shows up at the create.
          if (!(error instanceof SinkError && error.kind === "rejected")) throw error;
        }
      }
    },
    async createIssue(draft) {
      const data = await request("POST /repos/{owner}/{repo}/issues", { ...draft });
      return Number(obj(data)["number"]);
    },
    async updateIssue(number, patch) {
      await request("PATCH /repos/{owner}/{repo}/issues/{issue_number}", { issue_number: number, ...patch });
    },
    async addComment(number, body) {
      await request("POST /repos/{owner}/{repo}/issues/{issue_number}/comments", { issue_number: number, body });
    },
  };
}

export function createRunReader(options: GitHubOptions): RunReader {
  const request = connect(options);
  return {
    async getRun(runId) {
      const run = obj(await request("GET /repos/{owner}/{repo}/actions/runs/{run_id}", { run_id: runId }));
      return {
        path: str(run["path"]),
        event: str(run["event"]),
        status: str(run["status"]),
        conclusion: str(run["conclusion"]),
        headBranch: str(run["head_branch"]),
        headSha: str(run["head_sha"]),
        repository: str(obj(run["repository"])["full_name"]),
        headRepository: str(obj(run["head_repository"])["full_name"]),
        createdAt: str(run["created_at"]),
      };
    },
  };
}
