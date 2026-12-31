// Read-only GitHub access for analysis. Every REST request is a GET; the one
// POST is a fixed GraphQL query, because REST does not say whether a review
// thread is resolved. Errors carry a kind, never a response body or token.

export type ReadErrorKind = "not_found" | "forbidden" | "rate_limited" | "too_large" | "failed";

export class ReadError extends Error {
  readonly kind: ReadErrorKind;

  constructor(kind: ReadErrorKind) {
    super(`github read failed: ${kind}`);
    this.name = "ReadError";
    this.kind = kind;
  }
}

export interface PullRequest {
  number: number;
  title: string;
  body: string;
  state: string;
  draft: boolean;
  baseRef: string;
  baseSha: string;
  headRef: string;
  headSha: string;
  headRepository: string;
  defaultBranch: string;
  changedFiles: number | null;
}
export interface ChangedFile {
  path: string;
  status: string;
  previousPath?: string;
}
export interface Check {
  name: string;
  status: string;
  conclusion: string | null;
  url: string;
}
export interface Run {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  headSha: string;
  url: string;
}
export interface Step {
  number: number;
  name: string;
  conclusion: string | null;
  startedAt: string | null;
  completedAt: string | null;
}
export interface Job {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  url: string;
  steps: Step[];
}
export interface JobLog {
  text: string;
  truncated: boolean;
}

export interface RepositoryReader {
  getPullRequest(number: number): Promise<PullRequest>;
  listOpenPullRequests(): Promise<PullRequest[]>;
  listFiles(number: number): Promise<ChangedFile[]>;
  listCommits(number: number): Promise<Array<{ sha: string; message: string }>>;
  listReviews(number: number): Promise<Array<{ author: string; state: string; url: string }>>;
  listReviewThreads(
    number: number,
  ): Promise<Array<{ resolved: boolean; outdated: boolean; path: string; line: number | null; url: string }>>;
  listCheckRuns(sha: string): Promise<Check[]>;
  listStatuses(sha: string): Promise<Array<{ name: string; state: string; url: string }>>;
  listWorkflowRuns(sha: string): Promise<Run[]>;
  getWorkflowRun(id: number): Promise<Run>;
  listJobs(runId: number): Promise<Job[]>;
  getJobLog(jobId: number): Promise<JobLog>;
  requiredChecks(branch: string): Promise<string[]>;
  compare(base: string, head: string): Promise<{ behindBy: number; aheadBy: number }>;
  listTree(sha: string): Promise<Array<{ path: string; sha: string }>>;
}

export interface ReaderOptions {
  token: string;
  repository: string;
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (typeof v === "object" && v !== null ? (v as Json) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const orNull = (v: unknown): string | null => (typeof v === "string" ? v : null);
const arr = (v: unknown): unknown[] => {
  if (!Array.isArray(v)) throw new ReadError("failed");
  return v;
};

const API = "https://api.github.com";
const PER_PAGE = 100;
const MAX_PAGES = 30;
const MAX_LOG = 1_000_000;
// Where GitHub redirects a log download.
const LOG_HOSTS = [".actions.githubusercontent.com", ".blob.core.windows.net"];

const THREADS = `query($owner:String!,$repo:String!,$number:Int!,$after:String){
  repository(owner:$owner,name:$repo){pullRequest(number:$number){
    reviewThreads(first:100,after:$after){pageInfo{hasNextPage endCursor}
      nodes{isResolved isOutdated path line comments(first:1){nodes{url}}}}}}}`;

const kindOf = (status: number, remaining: string | null): ReadErrorKind => {
  if (status === 404) return "not_found";
  if (status === 429 || (status === 403 && remaining === "0")) return "rate_limited";
  return status === 401 || status === 403 ? "forbidden" : "failed";
};

export function createRepositoryReader(options: ReaderOptions): RepositoryReader {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const [owner = "", repo = ""] = options.repository.split("/");
  const root = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const headers = {
    authorization: `Bearer ${options.token}`,
    accept: "application/vnd.github+json",
    "user-agent": "rinavi-bot",
    "x-github-api-version": "2022-11-28",
  };

  async function send(url: string, init: RequestInit): Promise<Response> {
    try {
      return await fetchImpl(url, { ...init, signal: AbortSignal.timeout(30_000) });
    } catch {
      throw new ReadError("failed");
    }
  }

  async function json(url: string, init: RequestInit = {}): Promise<unknown> {
    const response = await send(url, { headers, redirect: "error", ...init });
    if (!response.ok) throw new ReadError(kindOf(response.status, response.headers.get("x-ratelimit-remaining")));
    try {
      return await response.json();
    } catch {
      throw new ReadError("failed");
    }
  }

  const get = (path: string, query: Record<string, string> = {}): Promise<unknown> => {
    const search = new URLSearchParams(query).toString();
    return json(`${API}${root}${path}${search ? `?${search}` : ""}`);
  };

  async function pages<T>(path: string, map: (v: Json) => T, key?: string, query: Record<string, string> = {}) {
    const all: T[] = [];
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const data = await get(path, { ...query, per_page: String(PER_PAGE), page: String(page) });
      const items = arr(key === undefined ? data : obj(data)[key]);
      all.push(...items.map((item) => map(obj(item))));
      if (items.length < PER_PAGE) return all;
    }
    // A cut-off list must not pass for the whole one.
    throw new ReadError("too_large");
  }

  const toPull = (p: Json): PullRequest => {
    const base = obj(p["base"]);
    const head = obj(p["head"]);
    return {
      number: Number(p["number"]),
      title: str(p["title"]),
      body: str(p["body"]),
      state: str(p["state"]),
      draft: p["draft"] === true,
      baseRef: str(base["ref"]),
      baseSha: str(base["sha"]),
      headRef: str(head["ref"]),
      headSha: str(head["sha"]),
      headRepository: str(obj(head["repo"])["full_name"]),
      defaultBranch: str(obj(base["repo"])["default_branch"]),
      changedFiles: typeof p["changed_files"] === "number" ? p["changed_files"] : null,
    };
  };
  const toRun = (r: Json): Run => ({
    id: Number(r["id"]),
    name: str(r["name"]),
    status: str(r["status"]),
    conclusion: orNull(r["conclusion"]),
    headSha: str(r["head_sha"]),
    url: str(r["html_url"]),
  });

  async function readLog(response: Response): Promise<JobLog> {
    // Keeps the end of the log, where failures are reported.
    const chunks: Uint8Array[] = [];
    let size = 0;
    let truncated = false;
    try {
      for await (const chunk of response.body ?? []) {
        chunks.push(chunk);
        size += chunk.byteLength;
        while (size - (chunks[0]?.byteLength ?? 0) >= MAX_LOG) {
          size -= chunks.shift()!.byteLength;
          truncated = true;
        }
      }
    } catch {
      throw new ReadError("failed");
    }
    let bytes = Buffer.concat(chunks);
    if (bytes.byteLength > MAX_LOG) {
      bytes = bytes.subarray(bytes.byteLength - MAX_LOG);
      truncated = true;
    }
    return { text: bytes.toString("utf8"), truncated };
  }

  return {
    getPullRequest: async (n) => toPull(obj(await get(`/pulls/${n}`))),
    listOpenPullRequests: () => pages("/pulls", toPull, undefined, { state: "open" }),
    listFiles: (n) =>
      pages(`/pulls/${n}/files`, (f) => ({
        path: str(f["filename"]),
        status: str(f["status"]),
        ...(typeof f["previous_filename"] === "string" ? { previousPath: f["previous_filename"] } : {}),
      })),
    listCommits: (n) =>
      pages(`/pulls/${n}/commits`, (c) => ({ sha: str(c["sha"]), message: str(obj(c["commit"])["message"]) })),
    listReviews: (n) =>
      pages(`/pulls/${n}/reviews`, (r) => ({
        author: str(obj(r["user"])["login"]),
        state: str(r["state"]),
        url: str(r["html_url"]),
      })),
    async listReviewThreads(number) {
      const all = [];
      let after: string | null = null;
      for (let page = 1; page <= MAX_PAGES; page += 1) {
        const body = JSON.stringify({ query: THREADS, variables: { owner, repo, number, after } });
        const data = obj(await json(`${API}/graphql`, { method: "POST", body }));
        const threads = obj(obj(obj(obj(data["data"])["repository"])["pullRequest"])["reviewThreads"]);
        if (data["errors"] !== undefined || !Array.isArray(threads["nodes"])) throw new ReadError("failed");
        for (const node of threads["nodes"].map(obj)) {
          const first = obj((obj(node["comments"])["nodes"] as unknown[] | undefined)?.[0]);
          all.push({
            resolved: node["isResolved"] === true,
            outdated: node["isOutdated"] === true,
            path: str(node["path"]),
            line: typeof node["line"] === "number" ? node["line"] : null,
            url: str(first["url"]),
          });
        }
        const info = obj(threads["pageInfo"]);
        if (info["hasNextPage"] !== true) return all;
        after = str(info["endCursor"]);
      }
      throw new ReadError("too_large");
    },
    listCheckRuns: (sha) =>
      pages(
        `/commits/${encodeURIComponent(sha)}/check-runs`,
        (c) => ({
          name: str(c["name"]),
          status: str(c["status"]),
          conclusion: orNull(c["conclusion"]),
          url: str(c["html_url"]),
        }),
        "check_runs",
      ),
    listStatuses: (sha) =>
      pages(
        `/commits/${encodeURIComponent(sha)}/status`,
        (s) => ({ name: str(s["context"]), state: str(s["state"]), url: str(s["target_url"]) }),
        "statuses",
      ),
    listWorkflowRuns: (sha) => pages("/actions/runs", toRun, "workflow_runs", { head_sha: sha }),
    getWorkflowRun: async (id) => toRun(obj(await get(`/actions/runs/${id}`))),
    listJobs: (runId) =>
      pages(
        `/actions/runs/${runId}/jobs`,
        (j) => ({
          id: Number(j["id"]),
          name: str(j["name"]),
          status: str(j["status"]),
          conclusion: orNull(j["conclusion"]),
          url: str(j["html_url"]),
          steps: (Array.isArray(j["steps"]) ? j["steps"] : []).map(obj).map((s) => ({
            number: Number(s["number"]),
            name: str(s["name"]),
            conclusion: orNull(s["conclusion"]),
            startedAt: orNull(s["started_at"]),
            completedAt: orNull(s["completed_at"]),
          })),
        }),
        "jobs",
        { filter: "latest" },
      ),
    async getJobLog(jobId) {
      const first = await send(`${API}${root}/actions/jobs/${jobId}/logs`, { headers, redirect: "manual" });
      if (first.status !== 302) {
        throw new ReadError(kindOf(first.status, first.headers.get("x-ratelimit-remaining")));
      }
      let target: URL;
      try {
        target = new URL(first.headers.get("location") ?? "");
      } catch {
        throw new ReadError("failed");
      }
      if (target.protocol !== "https:" || !LOG_HOSTS.some((host) => target.hostname.endsWith(host))) {
        throw new ReadError("failed");
      }
      // The address is already signed: the token must not follow it.
      const log = await send(target.href, { redirect: "error" });
      if (!log.ok) throw new ReadError("failed");
      return readLog(log);
    },
    async requiredChecks(branch) {
      const rules = await pages(`/rules/branches/${encodeURIComponent(branch)}`, (r) => r);
      const names = rules
        .filter((r) => r["type"] === "required_status_checks")
        .flatMap((r) => {
          const list = obj(r["parameters"])["required_status_checks"];
          return Array.isArray(list) ? list.map((c) => str(obj(c)["context"])) : [];
        });
      return [...new Set(names.filter(Boolean))];
    },
    async compare(base, head) {
      const data = obj(await get(`/compare/${encodeURIComponent(base)}...${encodeURIComponent(head)}`, { per_page: "1" }));
      if (typeof data["behind_by"] !== "number" || typeof data["ahead_by"] !== "number") throw new ReadError("failed");
      return { behindBy: data["behind_by"], aheadBy: data["ahead_by"] };
    },
    async listTree(sha) {
      const data = obj(await get(`/git/trees/${encodeURIComponent(sha)}`, { recursive: "1" }));
      if (data["truncated"] === true) throw new ReadError("too_large");
      return arr(data["tree"])
        .map(obj)
        .filter((e) => e["type"] === "blob")
        .map((e) => ({ path: str(e["path"]), sha: str(e["sha"]) }));
    },
  };
}
