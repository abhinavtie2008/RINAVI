// `fix <issue> --plan`, `--check` and `--apply`. The manual workflow runs the
// last two: `--check` before an App token exists.
import { join } from "node:path";
import type { Env } from "../audit/redact.ts";
import type { BotConfig } from "../config/config.ts";
import { createPrSink, type PrSink, type PrSinkOptions } from "../github/pr-sink.ts";
import { createRepositoryReader, type ReaderOptions, type RepositoryReader } from "../github/reader.ts";
import { safeOutDir, writeReports } from "../intel/out.ts";
import type { CliResult } from "../run.ts";
import { headOf } from "../signals/command.ts";
import { type ApplyRequest, applyFix, checkFix } from "./apply.ts";
import { buildFixPlan, describePlan, type FixContext } from "./plan.ts";

export const FIX_USAGE =
  "usage: fix <issue-number> --plan [--out <dir>]\n" +
  "       fix <issue-number> --check --plan-id <16-hex> [--override] [--out <dir>]\n" +
  "       fix <issue-number> --apply --plan-id <16-hex> [--override]\n";

export interface FixDeps {
  env?: Env;
  reader?: (options: ReaderOptions) => RepositoryReader;
  prSink?: (options: PrSinkOptions) => PrSink;
  checkout?: string;
  now?: () => Date;
}

const REPOSITORY = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

type Mode = "--plan" | "--check" | "--apply";
interface Args {
  issue: number;
  mode: Mode;
  planId: string;
  override: boolean;
  out: string | undefined;
}

const MODES: readonly string[] = ["--plan", "--check", "--apply"];
const FLAGS: Record<Mode, readonly string[]> = {
  "--plan": ["--out"],
  "--check": ["--plan-id", "--override", "--out"],
  "--apply": ["--plan-id", "--override"],
};

function parseArgs(argv: readonly string[]): Args | null {
  const [, issue = "", mode = "", ...rest] = argv;
  if (!/^[1-9][0-9]{0,15}$/.test(issue) || !MODES.includes(mode)) return null;
  const args: Args = { issue: Number(issue), mode: mode as Mode, planId: "", override: false, out: undefined };
  for (let i = 0; i < rest.length; i += 1) {
    const flag = rest[i]!;
    if (!FLAGS[args.mode].includes(flag)) return null;
    if (flag === "--override") args.override = true;
    else if (flag === "--plan-id") args.planId = rest[++i] ?? "";
    else args.out = rest[++i];
  }
  return args.mode !== "--plan" && !/^[0-9a-f]{16}$/.test(args.planId) ? null : args;
}

const result = (code: number, line: string, audit = ""): CliResult => ({
  code,
  stdout: code === 0 ? line : "",
  stderr: code === 0 ? audit : `${line}${audit}`,
});

function requestOf(args: Args, env: Env): ApplyRequest {
  const runId = env["GITHUB_RUN_ID"] ?? "";
  return {
    issue: args.issue,
    planId: args.planId,
    actor: env["GITHUB_ACTOR"] ?? "",
    triggeringActor: env["GITHUB_TRIGGERING_ACTOR"] ?? "",
    attempt: env["GITHUB_RUN_ATTEMPT"] ?? "",
    checksPassed: (env["RINAVI_CHECKS_PASSED"] ?? "").split(",").filter(Boolean),
    override: args.override,
    ...(/^[0-9]{1,16}$/.test(runId) ? { runId } : {}),
  };
}

/** Writes the plan and the patched files, for the checks that run on them. */
async function plan(args: Args, ctx: FixContext): Promise<CliResult> {
  const out = args.out ?? join(ctx.checkout, "apps", "bot", "bot-report");
  if (!safeOutDir(out, ctx.checkout)) return result(2, "--out is inside the repository\n");
  if (args.mode === "--check") {
    const checked = await checkFix(requestOf(args, ctx.env), ctx);
    if (!checked.ok) return result(2, `${checked.message}\n`);
  }
  const built = await buildFixPlan(args.issue, ctx);
  // A check is only good for the plan that was asked for.
  if (args.mode === "--check" && !(built.ok && built.id === args.planId)) return result(2, "the plan changed\n");
  writeReports(out, { "plan.md": describePlan(built) });
  for (const file of built.ok ? built.files : []) {
    const at = file.path.lastIndexOf("/");
    writeReports(join(out, "patched", at < 0 ? "." : file.path.slice(0, at)), { [file.path.slice(at + 1)]: file.after });
  }
  return { code: built.ok ? 0 : 2, stdout: describePlan(built), stderr: "" };
}

async function apply(args: Args, ctx: FixContext, deps: FixDeps): Promise<CliResult> {
  const { env, repository, config } = ctx;
  if (env["GITHUB_REF"] !== "refs/heads/main") return result(2, "apply runs only on main\n");
  const appToken = env["RINAVI_BOT_APP_TOKEN"];
  if (!appToken) return result(2, "RINAVI_BOT_APP_TOKEN is not set\n");
  if (env["RINAVI_BOT_LOGIN"] !== config.sync.botLogin) return result(2, "the App is not the configured sync.bot_login\n");
  const sink = (deps.prSink ?? createPrSink)({ token: appToken, repository });
  const done = await applyFix(requestOf(args, env), ctx, sink);
  return result(done.code, `${done.message}\n`, done.audit);
}

export async function runFix(argv: readonly string[], config: BotConfig, deps: FixDeps): Promise<CliResult> {
  const args = parseArgs(argv);
  if (args === null) return { code: 1, stdout: "", stderr: FIX_USAGE };
  const env = deps.env ?? {};
  const refuse = (why: string): CliResult => ({ code: 2, stdout: "", stderr: `${why}\n` });
  const token = env["GITHUB_TOKEN"];
  const repository = env["GITHUB_REPOSITORY"] || "abhinavtie2008/RINAVI";
  if (!REPOSITORY.test(repository)) return refuse("GITHUB_REPOSITORY is not owner/name");
  if (!token) return refuse("GITHUB_TOKEN is not set");
  const checkout = deps.checkout ?? process.cwd();
  const ctx: FixContext = {
    config,
    reader: (deps.reader ?? createRepositoryReader)({ token, repository }) as FixContext["reader"],
    repository,
    checkout,
    checkoutSha: headOf(checkout),
    now: (deps.now ?? (() => new Date()))(),
    publicOutput: true,
    env,
  };

  try {
    return await (args.mode === "--apply" ? apply(args, ctx, deps) : plan(args, ctx));
  } catch {
    return result(5, "GitHub could not be read\n");
  }
}
