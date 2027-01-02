// The read-only commands: `pr-summary`, `pr-dependencies`, `ci-diagnose` and
// `graph`. None of them writes to GitHub.
import { join } from "node:path";
import { createAuditLogger } from "../audit/audit.ts";
import type { Env } from "../audit/redact.ts";
import { authoriseCommand } from "../commands/commands.ts";
import type { ConfigResult } from "../config/config.ts";
import type { BotCommand } from "../domain/models.ts";
import { isCommitSha } from "../evidence/evidence.ts";
import { createRepositoryReader, type ReaderOptions, ReadError, type RepositoryReader } from "../github/reader.ts";
import type { CliResult } from "../run.ts";
import { buildDependencies } from "./dependencies.ts";
import { diagnoseCi } from "./diagnosis.ts";
import { renderReport, type Report } from "./facts.ts";
import { buildGraph, type Graph, readVerifiedFiles } from "./graph.ts";
import { safeOutDir, writeReports } from "./out.ts";
import { buildPrSummary } from "./summary.ts";

export const INTEL_COMMANDS = ["pr-summary", "pr-dependencies", "ci-diagnose"] as const;
export type IntelCommand = (typeof INTEL_COMMANDS)[number];

export const INTEL_USAGE =
  "usage: pr-summary <number> [--graph-sha <40-hex>] [--out <dir>]\n" +
  "       pr-dependencies <number> [--out <dir>]\n" +
  "       ci-diagnose <number-or-run-id> [--out <dir>]\n" +
  "       graph <40-hex> [--out <dir>]\n";

export interface IntelDeps {
  env?: Env;
  reader?: (options: ReaderOptions) => RepositoryReader;
  /** The local checkout the graph reads. */
  checkout?: string;
}

const REPOSITORY = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const DEFAULT_REPOSITORY = "abhinavtie2008/RINAVI";

export const isIntelCommand = (name: string | undefined): boolean =>
  name === "graph" || INTEL_COMMANDS.some((c) => c === name);

const build = (
  name: IntelCommand,
  reader: RepositoryReader,
  repository: string,
  target: number,
  graph?: Graph,
): Promise<Report> => {
  if (name === "pr-summary") return buildPrSummary(reader, repository, target, graph);
  if (name === "pr-dependencies") return buildDependencies(reader, repository, target);
  return diagnoseCi(reader, repository, target);
};

export async function graphAt(reader: RepositoryReader, repository: string, sha: string, checkout: string) {
  const { files, excluded } = readVerifiedFiles(checkout, await reader.listTree(sha));
  return { graph: buildGraph(repository, sha, files), excluded };
}

/** For a comment command: authorised first, and it only ever reads. */
export async function handleCommand(
  command: BotCommand,
  config: ConfigResult,
  deps: { reader: RepositoryReader; repository: string },
): Promise<{ allowed: false; reason: string } | { allowed: true; markdown: string }> {
  const decision = authoriseCommand(command, config);
  if (!decision.allowed) return { allowed: false, reason: decision.reason };
  const name = INTEL_COMMANDS.find((c) => c === command.name);
  if (!name) return { allowed: false, reason: "not a read command this handler runs" };
  const report = await build(name, deps.reader, deps.repository, Number(command.args[0]));
  return { allowed: true, markdown: renderReport(report) };
}

export async function runIntel(argv: readonly string[], deps: IntelDeps): Promise<CliResult> {
  const [name, target, ...rest] = argv;
  const options = new Map<string, string>();
  for (let i = 0; i < rest.length; i += 2) {
    const [flag = "", value] = [rest[i], rest[i + 1]];
    const known = flag === "--out" || (flag === "--graph-sha" && name === "pr-summary");
    if (!known || value === undefined || options.has(flag)) return { code: 1, stdout: "", stderr: INTEL_USAGE };
    options.set(flag, value);
  }
  const graphSha = name === "graph" ? target : options.get("--graph-sha");
  const badTarget = name === "graph" ? !isCommitSha(target) : !/^[1-9][0-9]{0,15}$/.test(target ?? "");
  if (badTarget || (graphSha !== undefined && !isCommitSha(graphSha))) {
    return { code: 1, stdout: "", stderr: INTEL_USAGE };
  }

  const env = deps.env ?? {};
  const token = env["GITHUB_TOKEN"];
  const repository = env["GITHUB_REPOSITORY"] || DEFAULT_REPOSITORY;
  if (!token) return { code: 2, stdout: "", stderr: "GITHUB_TOKEN is not set\n" };
  if (!REPOSITORY.test(repository)) return { code: 2, stdout: "", stderr: "GITHUB_REPOSITORY is not owner/name\n" };
  const reader = (deps.reader ?? createRepositoryReader)({ token, repository });
  const checkout = deps.checkout ?? process.cwd();
  const out = options.get("--out") ?? join(checkout, "apps", "bot", "bot-report");
  if (!safeOutDir(out, checkout)) return { code: 2, stdout: "", stderr: "--out is inside the repository\n" };

  try {
    let json: unknown;
    let markdown: string;
    if (name === "graph") {
      const { graph, excluded } = await graphAt(reader, repository, graphSha!, checkout);
      json = { schemaVersion: 1, kind: "graph", excludedFiles: excluded, ...graph };
      markdown =
        `# graph: ${repository}\n\nCommit \`${graph.commitSha}\`: ${graph.entities.length} entities, ` +
        `${graph.relations.length} relations, ${excluded} file(s) excluded as unreadable or different from the commit.\n`;
    } else {
      let graph: Graph | undefined;
      if (graphSha !== undefined) {
        // Without a graph the summary says so; it does not fail.
        graph = await graphAt(reader, repository, graphSha, checkout).then((g) => g.graph, () => undefined);
      }
      const report = await build(name as IntelCommand, reader, repository, Number(target), graph);
      json = report;
      markdown = renderReport(report);
    }
    writeReports(out, { "report.json": `${JSON.stringify(json, null, 2)}\n`, "report.md": markdown });
    let stderr = "";
    createAuditLogger((line) => (stderr += `${line}\n`), { env })({
      action: `${name}.read`,
      actor: env["GITHUB_ACTOR"] ?? "local",
      outcome: "allowed",
      details: { target: target ?? "" },
    });
    return { code: 0, stdout: markdown, stderr };
  } catch (error) {
    const message = error instanceof ReadError ? error.message : "unexpected error";
    return { code: 5, stdout: "", stderr: `${message}\n` };
  }
}
