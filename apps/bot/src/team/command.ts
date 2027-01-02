// `handle-event`, `ask` and `report`: the command line side of the team features.
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { createAuditLogger } from "../audit/audit.ts";
import type { Env } from "../audit/redact.ts";
import { parseCommand } from "../commands/commands.ts";
import type { BotConfig } from "../config/config.ts";
import { createRepositoryReader, type ReaderOptions, ReadError, type RepositoryReader } from "../github/reader.ts";
import { renderReport } from "../intel/facts.ts";
import { safeOutDir, writeReports } from "../intel/out.ts";
import type { CliResult } from "../run.ts";
import { headOf } from "../signals/command.ts";
import { answer } from "./answer.ts";
import type { TeamContext } from "./context.ts";
import { handleEvent } from "./event.ts";
import { buildTeamReport, type Period, windowOf } from "./report.ts";

export const TEAM_USAGE =
  "usage: ask '/rinavi <command>' [--out <dir>]\n" +
  "       report (daily|weekly) [--once] [--public] [--out <dir>]\n" +
  "       handle-event <event-file> [--out <dir>]\n";

export interface TeamDeps {
  env?: Env;
  reader?: (options: ReaderOptions) => RepositoryReader;
  checkout?: string;
  now?: () => Date;
}

const REPOSITORY = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const MAX_EVENT = 1_000_000;

export const isTeamCommand = (name: string | undefined): boolean =>
  name === "ask" || name === "report" || name === "handle-event";

interface Args {
  target: string;
  out: string | undefined;
  flags: Set<string>;
}

function parseArgs(argv: readonly string[]): Args | null {
  const [name, target, ...rest] = argv;
  const allowed = name === "report" ? ["--once", "--public"] : [];
  const flags = new Set<string>();
  let out: string | undefined;
  for (let i = 0; i < rest.length; i += 1) {
    const flag = rest[i]!;
    if (flag === "--out" && out === undefined && rest[i + 1] !== undefined) out = rest[++i];
    else if (allowed.includes(flag)) flags.add(flag);
    else return null;
  }
  if (target === undefined || (name === "report" && target !== "daily" && target !== "weekly")) return null;
  return { target, out, flags };
}

interface Output {
  markdown: string;
  name?: string;
}

async function ask(target: string, ctx: TeamContext): Promise<Output | CliResult> {
  // Whoever runs this already holds the token, so there is no allowlist here.
  const command = parseCommand(target, "local");
  if (!command) return { code: 1, stdout: "", stderr: "unknown or malformed command\n" };
  return { name: "rinavi-ask", markdown: await answer(command, ctx) };
}

async function report(args: Args, ctx: TeamContext): Promise<Output | CliResult> {
  const period = args.target as Period;
  const { name } = windowOf(period, ctx.now);
  if (args.flags.has("--once") && (await ctx.reader.hasArtifact(name))) {
    return { code: 0, stdout: `${name} already exists; nothing to do\n`, stderr: "" };
  }
  return { name, markdown: renderReport(await buildTeamReport(period, ctx)) };
}

async function event(file: string, ctx: TeamContext): Promise<Output | CliResult> {
  let payload: unknown;
  try {
    if (statSync(file).size > MAX_EVENT) throw new Error("too large");
    payload = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return { code: 1, stdout: "", stderr: "the event file could not be read\n" };
  }
  const result = await handleEvent(payload, ctx);
  const { outcome, markdown, name } = result;
  if (markdown === undefined) return { code: 0, stdout: `${outcome}\n`, stderr: "" };
  return { markdown, ...(name ? { name } : {}) };
}

export async function runTeam(argv: readonly string[], config: BotConfig, deps: TeamDeps): Promise<CliResult> {
  const command = argv[0]!;
  const args = parseArgs(argv);
  if (args === null) return { code: 1, stdout: "", stderr: TEAM_USAGE };
  const env = deps.env ?? {};
  const token = env["GITHUB_TOKEN"];
  const repository = env["GITHUB_REPOSITORY"] || "abhinavtie2008/RINAVI";
  const refuse = (why: string): CliResult => ({ code: 2, stdout: "", stderr: `${why}\n` });
  if (!REPOSITORY.test(repository)) return refuse("GITHUB_REPOSITORY is not owner/name");
  if (!token) return refuse("GITHUB_TOKEN is not set");
  const checkout = deps.checkout ?? process.cwd();
  const out = args.out ?? join(checkout, "apps", "bot", "bot-report");
  if (!safeOutDir(out, checkout)) return refuse("--out is inside the repository");

  const ctx: TeamContext = {
    config,
    reader: (deps.reader ?? createRepositoryReader)({ token, repository }) as TeamContext["reader"],
    repository,
    checkout,
    checkoutSha: headOf(checkout),
    now: (deps.now ?? (() => new Date()))(),
    // A comment event's output is a workflow summary, which anyone can read.
    publicOutput: command === "handle-event" || args.flags.has("--public"),
    env,
  };
  try {
    const output =
      command === "ask"
        ? await ask(args.target, ctx)
        : command === "report"
          ? await report(args, ctx)
          : await event(args.target, ctx);
    if ("code" in output) return output;
    const mark: Record<string, string> = output.name ? { "name.txt": output.name } : {};
    writeReports(out, { "report.md": output.markdown, ...mark });
    let stderr = "";
    createAuditLogger((line) => (stderr += `${line}\n`), { env })({
      action: `${command}.read`,
      actor: env["GITHUB_ACTOR"] ?? "local",
      outcome: "allowed",
      details: { name: output.name ?? "refused" },
    });
    return { code: 0, stdout: output.markdown, stderr };
  } catch (error) {
    return { code: 5, stdout: "", stderr: `${error instanceof ReadError ? error.message : "unexpected error"}\n` };
  }
}
