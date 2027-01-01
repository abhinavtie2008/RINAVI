// Synthetic issues, merged pull requests and runs for the team commands.
import { parseConfig } from "../../src/config/config.ts";
import { type ClosedPull, type Issue, ReadError, type Run, type TeamReader } from "../../src/github/reader.ts";
import type { TeamContext } from "../../src/team/context.ts";
import { fakeReader, REPO, world, type World } from "./intel.ts";
import { auditReader, HEAD, type SignalWorld } from "./signals.ts";

export const NOW = new Date("2027-01-04T09:00:00Z");

export const issue = (number: number, over: Partial<Issue> = {}): Issue => ({
  number,
  title: `Issue ${number}`,
  body: "",
  state: "open",
  labels: [],
  assignees: [],
  author: "maintainer",
  createdAt: "2026-12-30T00:00:00Z",
  updatedAt: "2026-12-30T00:00:00Z",
  closedAt: null,
  ...over,
});

export interface TeamWorld {
  issues: Issue[];
  closed: ClosedPull[];
  branchRuns: Run[];
  artifacts: string[];
  failing: string[];
  truncated: string[];
}

export function teamReader(over: Partial<TeamWorld> = {}): TeamReader {
  const data: TeamWorld = { issues: [], closed: [], branchRuns: [], artifacts: [], failing: [], truncated: [], ...over };
  const read = async <T>(name: string, value: T): Promise<T> => {
    if (data.failing.includes(name)) throw new ReadError("failed");
    return structuredClone(value);
  };
  const list = <T>(name: string, items: T[]) => read(name, { items, truncated: data.truncated.includes(name) });
  return {
    listIssues: (state) => list("issues", data.issues.filter((i) => state === "all" || i.state === "open")),
    getIssue: async (n) => {
      const found = data.issues.find((i) => i.number === n);
      if (!found) throw new ReadError("not_found");
      return found;
    },
    listClosedPulls: () => list("closed", data.closed),
    listBranchRuns: () => list("branchRuns", data.branchRuns),
    hasArtifact: (name) => read("artifacts", data.artifacts.includes(name)),
  };
}

export const reader = (
  team: Partial<TeamWorld> = {},
  intel: Partial<World> = {},
  audit: Partial<SignalWorld> = {},
) => ({ ...fakeReader(world(intel)), ...auditReader(audit), ...teamReader(team) });

export function context(over: Partial<TeamContext> = {}, yaml = "allowed_users: [octo]"): TeamContext {
  const parsed = parseConfig(`version: 1\n${yaml}\n`);
  if (!parsed.ok) throw new Error(parsed.errors.join());
  return {
    config: parsed.config,
    reader: reader(),
    repository: REPO,
    checkout: "/nonexistent",
    checkoutSha: HEAD,
    now: NOW,
    publicOutput: false,
    env: {},
    ...over,
  };
}
