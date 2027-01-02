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
  author?: string;
  baseRef: string;
  baseSha: string;
  headRef: string;
  headSha: string;
  headRepository: string;
  defaultBranch: string;
  changedFiles: number | null;
  labels?: string[];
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
  listTree(sha: string): Promise<Array<{ path: string; sha: string; mode?: string }>>;
}

export interface CodeAlert {
  number: number;
  state: string;
  tool: string;
  ruleId: string;
  severity: string;
  securitySeverity: string;
  title: string;
  path: string;
  line: number | null;
  url: string;
  createdAt: string | null;
  help: string;
}
export interface DependencyAlert {
  number: number;
  state: string;
  severity: string;
  summary: string;
  ghsaId: string;
  package: string;
  ecosystem: string;
  manifest: string;
  patched: string | null;
  url: string;
  createdAt: string | null;
}
export interface Analysis {
  tool: string;
  category: string;
  commitSha: string;
  error: string;
}
/** A list that says whether it is the whole list. */
export interface Listed<T> {
  items: T[];
  truncated: boolean;
}

/** What the security and documentation audits read. All GET. */
export interface AuditReader {
  listAnalyses(branch: string): Promise<Listed<Analysis>>;
  listCodeAlerts(branch: string): Promise<Listed<CodeAlert>>;
  listDependabotAlerts(): Promise<Listed<DependencyAlert>>;
  listBranches(): Promise<Array<{ name: string; sha: string }>>;
  commitExists(ref: string): Promise<boolean>;
}

export interface Issue {
  number: number;
  title: string;
  body: string;
  state: string;
  labels: string[];
  assignees: string[];
  author: string;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
  isPullRequest?: boolean;
}
export interface ClosedPull {
  number: number;
  title: string;
  mergedAt: string | null;
  baseRef: string;
  updatedAt: string;
}

/** What the team commands and reports read. All GET. */
export interface TeamReader {
  /** Issues only, newest activity first; `since` is a date. */
  listIssues(state: "open" | "all", since?: string): Promise<Listed<Issue>>;
  getIssue(number: number): Promise<Issue>;
  /** Holds every pull request closed since the date, and may hold older ones. */
  listClosedPulls(since: string): Promise<Listed<ClosedPull>>;
  listBranchRuns(branch: string, since: string, until: string): Promise<Listed<Run>>;
  hasArtifact(name: string): Promise<boolean>;
}

export interface ReaderOptions {
  token: string;
  repository: string;
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
  sleep?: (ms: number) => Promise<void>;
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (typeof v === "object" && v !== null ? (v as Json) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const orNull = (v: unknown): string | null => (typeof v === "string" ? v : null);
const arr = (v: unknown): unknown[] => {
  if (!Array.isArray(v)) throw new ReadError("failed");
  return v;
};

const names = (v: unknown, key: string): string[] =>
  (Array.isArray(v) ? v : []).map((item) => str(obj(item)[key])).filter(Boolean);

const toIssue = (i: Json): Issue => ({
  number: Number(i["number"]),
  title: str(i["title"]),
  body: str(i["body"]),
  state: str(i["state"]),
  labels: names(i["labels"], "name"),
  assignees: names(i["assignees"], "login"),
  author: str(obj(i["user"])["login"]),
  createdAt: str(i["created_at"]),
  updatedAt: str(i["updated_at"]),
  closedAt: orNull(i["closed_at"]),
  isPullRequest: i["pull_request"] !== undefined,
});

const API = "https://api.github.com";
const PER_PAGE = 100;
const MAX_PAGES = 30;
const MAX_LOG = 1_000_000;
// Where GitHub redirects a log download.
// Runs that test the branch itself. Comment and pull request runs can name it
// too, and anyone can start those.
const BRANCH_EVENTS = new Set(["push", "schedule", "workflow_dispatch", "dynamic"]);
// GitHub serves no more than this many filtered runs.
const MAX_FILTERED = 1000;
// The longest rate-limit wait worth sitting through.
const MAX_WAIT_SECONDS = 60;
const LOG_HOSTS = [".actions.githubusercontent.com", ".blob.core.windows.net"];

const THREADS = `query($owner:String!,$repo:String!,$number:Int!,$after:String){
  repository(owner:$owner,name:$repo){pullRequest(number:$number){
    reviewThreads(first:100,after:$after){pageInfo{hasNextPage endCursor}
      nodes{isResolved isOutdated path line comments(first:1){nodes{url}}}}}}}`;

const kindOf = ({ status, headers }: Response): ReadErrorKind => {
  if (status === 404) return "not_found";
  // A secondary limit is a 403 that says when to come back.
  const limited = headers.get("x-ratelimit-remaining") === "0" || headers.has("retry-after");
  if (status === 429 || (status === 403 && limited)) return "rate_limited";
  return status === 401 || status === 403 ? "forbidden" : "failed";
};

export function createRepositoryReader(options: ReaderOptions): RepositoryReader & AuditReader & TeamReader {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const [owner = "", repo = ""] = options.repository.split("/");
  const root = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const headers = {
    authorization: `Bearer ${options.token}`,
    accept: "application/vnd.github+json",
    "user-agent": "rinavi-bot",
    "x-github-api-version": "2022-11-28",
  };

  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));

  /** Waits out one short rate limit; every request is a read, so it can be repeated. */
  async function send(url: string, init: RequestInit): Promise<Response> {
    const response = await once(url, init);
    const wait = Number(response.headers.get("retry-after") ?? Number.NaN);
    if ((response.status !== 429 && response.status !== 403) || !(wait >= 0 && wait <= MAX_WAIT_SECONDS)) {
      return response;
    }
    await sleep(wait * 1000);
    return once(url, init);
  }

  async function once(url: string, init: RequestInit): Promise<Response> {
    try {
      return await fetchImpl(url, { ...init, signal: AbortSignal.timeout(30_000) });
    } catch {
      throw new ReadError("failed");
    }
  }

  async function json(url: string, init: RequestInit = {}): Promise<unknown> {
    const response = await send(url, { headers, redirect: "error", ...init });
    if (!response.ok) throw new ReadError(kindOf(response));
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

  /** Pages until `done` or a short page; a list cut at the limit says so. */
  async function until<T>(
    path: string,
    query: Record<string, string>,
    map: (v: Json) => T,
    done: (last: T) => boolean,
    key?: string,
  ): Promise<Listed<T>> {
    const items: T[] = [];
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const data = await get(path, { ...query, per_page: String(PER_PAGE), page: String(page) });
      const batch = arr(key === undefined ? data : obj(data)[key]).map((item) => map(obj(item)));
      items.push(...batch);
      if (batch.length < PER_PAGE || done(batch[batch.length - 1]!)) return { items, truncated: false };
    }
    return { items, truncated: true };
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
      author: str(obj(p["user"])["login"]),
      baseRef: str(base["ref"]),
      baseSha: str(base["sha"]),
      headRef: str(head["ref"]),
      headSha: str(head["sha"]),
      headRepository: str(obj(head["repo"])["full_name"]),
      defaultBranch: str(obj(base["repo"])["default_branch"]),
      changedFiles: typeof p["changed_files"] === "number" ? p["changed_files"] : null,
      labels: names(p["labels"], "name"),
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

  /** Follows `Link: rel="next"`, which the alert endpoints page with. */
  async function linked<T>(path: string, query: Record<string, string>, map: (v: Json) => T): Promise<Listed<T>> {
    const items: T[] = [];
    let url: string | null = `${API}${root}${path}?${new URLSearchParams({ ...query, per_page: String(PER_PAGE) })}`;
    for (let page = 1; url !== null; page += 1) {
      const response: Response = await send(url, { headers, redirect: "error" });
      if (!response.ok) throw new ReadError(kindOf(response));
      let data: unknown;
      try {
        data = await response.json();
      } catch {
        throw new ReadError("failed");
      }
      items.push(...arr(data).map((item) => map(obj(item))));
      const next: string | null = /<([^>]+)>;\s*rel="next"/.exec(response.headers.get("link") ?? "")?.[1] ?? null;
      // The token only goes to the API, and a cut list says so.
      if (next !== null && (!next.startsWith(`${API}/`) || page >= MAX_PAGES)) return { items, truncated: true };
      url = next;
    }
    return { items, truncated: false };
  }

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
    async listIssues(state, since) {
      const query = { state, sort: "updated", direction: "desc", ...(since ? { since: `${since}T00:00:00Z` } : {}) };
      // The issues endpoint also returns pull requests.
      const all = await linked("/issues", query, (i) => (i["pull_request"] === undefined ? toIssue(i) : null));
      return { items: all.items.filter((i) => i !== null), truncated: all.truncated };
    },
    getIssue: async (n) => toIssue(obj(await get(`/issues/${n}`))),
    listClosedPulls: (since) =>
      until(
        "/pulls",
        { state: "closed", sort: "updated", direction: "desc" },
        (p) => ({
          number: Number(p["number"]),
          title: str(p["title"]),
          mergedAt: orNull(p["merged_at"]),
          baseRef: str(obj(p["base"])["ref"]),
          updatedAt: str(p["updated_at"]),
        }),
        (last) => last.updatedAt.slice(0, 10) < since,
      ),
    async listBranchRuns(branch, since, to) {
      const items: Run[] = [];
      let seen = 0;
      for (let page = 1; page <= MAX_FILTERED / PER_PAGE; page += 1) {
        const query = { branch, created: `${since}..${to}`, per_page: String(PER_PAGE), page: String(page) };
        const data = obj(await get("/actions/runs", query));
        const batch = arr(data["workflow_runs"]).map(obj);
        seen += batch.length;
        const own = batch.filter(
          (run) =>
            str(obj(run["head_repository"])["full_name"]) === options.repository &&
            BRANCH_EVENTS.has(str(run["event"])) &&
            !str(run["path"]).startsWith(".github/workflows/rinavi-bot-"),
        );
        items.push(...own.map(toRun));
        if (batch.length < PER_PAGE) {
          return { items, truncated: Number(data["total_count"] ?? seen) > seen };
        }
      }
      return { items, truncated: true };
    },
    async hasArtifact(name) {
      const data = obj(await get("/actions/artifacts", { name, per_page: String(PER_PAGE) }));
      // Only a run of this repository's main counts: a fork can upload any name.
      return arr(data["artifacts"]).some((item) => {
        const artifact = obj(item);
        const run = obj(artifact["workflow_run"]);
        const here = run["repository_id"] !== undefined && run["repository_id"] === run["head_repository_id"];
        return artifact["expired"] !== true && here && run["head_branch"] === "main";
      });
    },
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
        throw new ReadError(kindOf(first));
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
    listAnalyses: (branch) =>
      // Newest first: one page holds the latest run of each tool.
      linked("/code-scanning/analyses", { ref: `refs/heads/${branch}` }, (a) => ({
        tool: str(obj(a["tool"])["name"]),
        category: str(a["category"]),
        commitSha: str(a["commit_sha"]),
        error: str(a["error"]),
      })),
    listCodeAlerts: (branch) =>
      linked("/code-scanning/alerts", { ref: `refs/heads/${branch}`, state: "open" }, (a) => {
        const rule = obj(a["rule"]);
        const location = obj(obj(a["most_recent_instance"])["location"]);
        return {
          number: Number(a["number"]),
          state: str(a["state"]),
          tool: str(obj(a["tool"])["name"]),
          ruleId: str(rule["id"]),
          severity: str(rule["severity"]),
          securitySeverity: str(rule["security_severity_level"]),
          title: str(rule["description"]),
          path: str(location["path"]),
          line: typeof location["start_line"] === "number" ? location["start_line"] : null,
          url: str(a["html_url"]),
          createdAt: orNull(a["created_at"]),
          help: str(rule["help_uri"]),
        };
      }),
    listDependabotAlerts: () =>
      linked("/dependabot/alerts", { state: "open" }, (a) => {
        const advisory = obj(a["security_advisory"]);
        const dependency = obj(a["dependency"]);
        const vulnerability = obj(a["security_vulnerability"]);
        return {
          number: Number(a["number"]),
          state: str(a["state"]),
          severity: str(advisory["severity"]),
          summary: str(advisory["summary"]),
          ghsaId: str(advisory["ghsa_id"]),
          package: str(obj(dependency["package"])["name"]),
          ecosystem: str(obj(dependency["package"])["ecosystem"]),
          manifest: str(dependency["manifest_path"]),
          patched: orNull(obj(vulnerability["first_patched_version"])["identifier"]),
          url: str(a["html_url"]),
          createdAt: orNull(a["created_at"]),
        };
      }),
    listBranches: () => pages("/branches", (b) => ({ name: str(b["name"]), sha: str(obj(b["commit"])["sha"]) })),
    async commitExists(ref) {
      const response = await send(`${API}${root}/commits/${encodeURIComponent(ref)}`, { headers, redirect: "error" });
      if (response.ok) return true;
      if (response.status === 404 || response.status === 422) return false;
      throw new ReadError(kindOf(response));
    },
    async listTree(sha) {
      const data = obj(await get(`/git/trees/${encodeURIComponent(sha)}`, { recursive: "1" }));
      if (data["truncated"] === true) throw new ReadError("too_large");
      return arr(data["tree"])
        .map(obj)
        .filter((e) => e["type"] === "blob")
        .map((e) => ({ path: str(e["path"]), sha: str(e["sha"]), mode: str(e["mode"]) }));
    },
  };
}
