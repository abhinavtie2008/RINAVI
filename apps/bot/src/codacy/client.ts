// Read-only client for Codacy API v3. It can make three requests and no others:
// two of them are POSTs, which Codacy uses for searches.
// Errors carry a kind and a status, never a response body or the token.
export type CodacyErrorKind = "rate_limited" | "http" | "network" | "bad_response";

export class CodacyError extends Error {
  readonly kind: CodacyErrorKind;
  readonly status: number | null;

  constructor(kind: CodacyErrorKind, status: number | null = null) {
    super(`codacy request failed: ${kind}${status === null ? "" : ` (${status})`}`);
    this.name = "CodacyError";
    this.kind = kind;
    this.status = status;
  }
}

export interface CodacyTarget {
  provider: string;
  organization: string;
  repository: string;
}

export interface CodacyApi {
  getRepository(branch: string): Promise<unknown>;
  searchIssues(branch: string, cursor?: string): Promise<unknown>;
  searchIgnoredIssues(branch: string, cursor?: string): Promise<unknown>;
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface ClientOptions {
  token: string;
  target: CodacyTarget;
  fetchImpl?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
}

const BASE = "https://api.codacy.com/api/v3";
const PAGE_SIZE = "100";
const ATTEMPTS = 4;
// Codacy documents 503/504 for its rate limit; its own client also lists 429.
const RETRY_STATUSES = new Set([429, 503, 504]);
const MAX_WAIT_MS = 60_000;

export function createCodacyClient(options: ClientOptions): CodacyApi {
  const fetchImpl: FetchLike = options.fetchImpl ?? globalThis.fetch;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const { provider, organization, repository } = options.target;
  const [p, o, r] = [provider, organization, repository].map(encodeURIComponent);
  const root = `${BASE}/analysis/organizations/${p}/${o}/repositories/${r}`;

  async function request(url: string, method: "GET" | "POST", body?: string): Promise<unknown> {
    for (let attempt = 1; ; attempt += 1) {
      let response: Response;
      try {
        response = await fetchImpl(url, {
          method,
          headers: {
            "api-token": options.token,
            accept: "application/json",
            ...(body === undefined ? {} : { "content-type": "application/json" }),
          },
          ...(body === undefined ? {} : { body }),
          // A redirect could carry the token to another host.
          redirect: "error",
          signal: AbortSignal.timeout(30_000),
        });
      } catch {
        throw new CodacyError("network");
      }
      if (RETRY_STATUSES.has(response.status)) {
        if (attempt === ATTEMPTS) throw new CodacyError("rate_limited", response.status);
        const retryAfter = Number(response.headers.get("retry-after"));
        const wait = retryAfter > 0 ? retryAfter * 1000 : 5000 * 2 ** (attempt - 1);
        await sleep(Math.min(wait, MAX_WAIT_MS));
        continue;
      }
      if (!response.ok) throw new CodacyError("http", response.status);
      try {
        return await response.json();
      } catch {
        throw new CodacyError("bad_response", response.status);
      }
    }
  }

  const search = (path: string, branch: string, cursor?: string): Promise<unknown> => {
    const query = new URLSearchParams({ limit: PAGE_SIZE, ...(cursor ? { cursor } : {}) });
    return request(`${root}/${path}/search?${query}`, "POST", JSON.stringify({ branchName: branch }));
  };

  return {
    getRepository: (branch) => request(`${root}?${new URLSearchParams({ branch })}`, "GET"),
    searchIssues: (branch, cursor) => search("issues", branch, cursor),
    searchIgnoredIssues: (branch, cursor) => search("ignoredIssues", branch, cursor),
  };
}
