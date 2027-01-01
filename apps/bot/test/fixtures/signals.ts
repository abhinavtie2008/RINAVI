// Synthetic scanner and documentation data.
import { ReadError } from "../../src/github/reader.ts";
import type { AuditReader, CodeAlert, DependencyAlert } from "../../src/github/reader.ts";
import { REPO, sha } from "./intel.ts";

export const HEAD = sha("a");

export const codeAlert = (n: number, over: Partial<CodeAlert> = {}): CodeAlert => ({
  number: n,
  state: "open",
  tool: "CodeQL",
  ruleId: "js/example",
  severity: "error",
  securitySeverity: "high",
  title: "Example rule",
  path: "apps/web/x.ts",
  line: 3,
  url: `https://github.com/${REPO}/security/code-scanning/${n}`,
  createdAt: "2026-12-01T00:00:00Z",
  help: "",
  ...over,
});

export const depAlert = (n: number, over: Partial<DependencyAlert> = {}): DependencyAlert => ({
  number: n,
  state: "open",
  severity: "medium",
  summary: "Example advisory",
  ghsaId: "GHSA-aaaa-bbbb-cccc",
  package: "next",
  ecosystem: "npm",
  manifest: "apps/web/package.json",
  patched: "16.5.3",
  url: `https://github.com/${REPO}/security/dependabot/${n}`,
  createdAt: "2026-12-21T00:00:00Z",
  ...over,
});

export interface SignalWorld {
  analyses: Array<{ tool: string; category: string; commitSha: string; error: string }>;
  codeAlerts: CodeAlert[];
  depAlerts: DependencyAlert[];
  truncated: string[];
  failing: string[];
  commits: string[];
  branches: string[];
}

export function auditReader(over: Partial<SignalWorld> = {}): AuditReader {
  const data: SignalWorld = {
    analyses: [{ tool: "CodeQL", category: "js", commitSha: HEAD, error: "" }],
    codeAlerts: [],
    depAlerts: [],
    truncated: [],
    failing: [],
    commits: [],
    branches: ["main"],
    ...over,
  };
  const read = async <T>(name: string, value: T): Promise<T> => {
    if (data.failing.includes(name)) throw new ReadError("forbidden");
    return structuredClone(value);
  };
  const list = <T>(name: string, items: T[]) => read(name, { items, truncated: data.truncated.includes(name) });
  return {
    listAnalyses: () => list("analyses", data.analyses),
    listCodeAlerts: () => list("codeAlerts", data.codeAlerts),
    listDependabotAlerts: () => list("depAlerts", data.depAlerts),
    listBranches: () => read("branches", data.branches.map((name) => ({ name, sha: HEAD }))),
    commitExists: (ref) => read("commits", data.commits.some((c) => c.startsWith(ref))),
  };
}
