// The only writer of code: one new branch under rinavi-bot/fix-, one commit and
// one draft pull request. It has no way to update, merge, review or delete
// anything.
import { Octokit } from "@octokit/core";
import { isProtectedPath } from "../remediation/policy.ts";
import { classify, SinkError } from "./issue-sink.ts";

export interface DraftRequest {
  branch: string;
  baseSha: string;
  files: Array<{ path: string; content: string }>;
  commitMessage: string;
  title: string;
  body: string;
  /** Checked again here, just before writing. */
  protectedPaths: readonly string[];
}

export interface PrSink {
  openDraft(request: DraftRequest): Promise<{ number: number; url: string }>;
}

export interface PrSinkOptions {
  token: string;
  repository: string;
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
}

const BRANCH = /^rinavi-bot\/fix-[0-9]{1,16}-[0-9a-f]{8}(-[0-9]{1,16})?$/;
type Json = Record<string, unknown>;
const obj = (value: unknown): Json => (typeof value === "object" && value !== null ? (value as Json) : {});

export function createPrSink(options: PrSinkOptions): PrSink {
  const [owner = "", repo = ""] = options.repository.split("/");
  const silent = () => {};
  const octokit = new Octokit({
    auth: options.token,
    userAgent: "rinavi-bot",
    log: { debug: silent, info: silent, warn: silent, error: silent },
    request: { redirect: "error", ...(options.fetchImpl ? { fetch: options.fetchImpl } : {}) },
  });
  const call = async (route: string, parameters: Json): Promise<Json> => {
    try {
      const request = { signal: AbortSignal.timeout(30_000) };
      return obj((await octokit.request(route, { owner, repo, ...parameters, request })).data);
    } catch (error) {
      throw classify(error);
    }
  };
  const shaOf = (data: Json): string => {
    if (typeof data["sha"] !== "string") throw new SinkError("unknown_outcome");
    return data["sha"];
  };

  return {
    async openDraft(request) {
      const { branch, baseSha, files } = request;
      const blocked = files.some((f) => isProtectedPath(f.path, request.protectedPaths) || f.path.startsWith(".github/"));
      if (!BRANCH.test(branch) || files.length === 0 || blocked) throw new SinkError("rejected");

      const base = await call("GET /repos/{owner}/{repo}/git/commits/{commit_sha}", { commit_sha: baseSha });
      const tree = [];
      for (const file of files) {
        const blob = await call("POST /repos/{owner}/{repo}/git/blobs", { content: file.content, encoding: "utf-8" });
        tree.push({ path: file.path, mode: "100644", type: "blob", sha: shaOf(blob) });
      }
      const newTree = await call("POST /repos/{owner}/{repo}/git/trees", { base_tree: shaOf(obj(base["tree"])), tree });
      const commit = await call("POST /repos/{owner}/{repo}/git/commits", {
        message: request.commitMessage,
        tree: shaOf(newTree),
        parents: [baseSha],
      });
      // Fails if the branch is there already: nothing is ever moved or forced.
      await call("POST /repos/{owner}/{repo}/git/refs", { ref: `refs/heads/${branch}`, sha: shaOf(commit) });
      const pull = await call("POST /repos/{owner}/{repo}/pulls", {
        title: request.title,
        body: request.body,
        head: branch,
        base: "main",
        draft: true,
        maintainer_can_modify: false,
      });
      return { number: Number(pull["number"]), url: String(pull["html_url"]) };
    },
  };
}
