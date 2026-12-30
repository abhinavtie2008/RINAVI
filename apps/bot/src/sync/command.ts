// `codacy-sync --apply`. The only path to a GitHub write.
import { readFileSync, statSync } from "node:fs";
import { createAuditLogger } from "../audit/audit.ts";
import type { Env } from "../audit/redact.ts";
import { buildDryRunReport } from "../codacy/report.ts";
import { createCodacySource } from "../codacy/source.ts";
import type { CodacyApi } from "../codacy/client.ts";
import type { BotConfig } from "../config/config.ts";
import { createIssueSink, createRunReader, type GitHubOptions, type IssueSink, type RunReader } from "../github/issue-sink.ts";
import type { CliResult } from "../run.ts";
import { applyPlan } from "./apply.ts";
import { checkContext, checkReport, REPORT_ID } from "./gate.ts";
import { currentIdentity, findingsDigest, type Manifest } from "./manifest.ts";
import { planSync } from "./plan.ts";

export interface SyncDeps {
  issueSink?: (options: GitHubOptions) => IssueSink;
  runReader?: (options: GitHubOptions) => RunReader;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
}

export interface ApplyArgs {
  reportId: string;
  manifestPath: string;
  confirm: number | null;
}

export interface ApplyContext {
  config: BotConfig;
  configPath: string;
  env: Env;
  codacy: (token: string) => CodacyApi;
  repository: string;
  deps: SyncDeps;
}

const refuse = (why: string[]): CliResult => ({ code: 2, stdout: "", stderr: `apply refused: ${why.join("; ")}\n` });

function readManifest(path: string): Manifest | null {
  try {
    if (statSync(path).size > 16 * 1024) return null;
    const value: unknown = JSON.parse(readFileSync(path, "utf8"));
    return typeof value === "object" && value !== null ? (value as Manifest) : null;
  } catch {
    return null;
  }
}

export async function runApply(args: ApplyArgs, context: ApplyContext): Promise<CliResult> {
  const { config, env, repository, deps } = context;
  const early = checkContext(config, env, repository, args.reportId);
  if (early.length > 0) return refuse(early);

  const manifest = readManifest(args.manifestPath);
  if (manifest === null) return refuse(["the retained report is missing or unreadable"]);
  const headSha = env["GITHUB_SHA"] as string;
  const now = (deps.now ?? (() => new Date()))();
  const runId = REPORT_ID.exec(args.reportId)?.[1] as string;
  const github = (token: string | undefined) => ({ token: token as string, repository });

  try {
    const run = await (deps.runReader ?? createRunReader)(github(env["GITHUB_TOKEN"])).getRun(runId);
    const why = checkReport({
      reportId: args.reportId,
      manifest,
      run,
      identity: currentIdentity(context.configPath),
      repository,
      headSha,
      maxAgeHours: config.sync.maxReportAgeHours,
      now,
    });
    if (why.length > 0) return refuse(why);

    const source = createCodacySource(context.codacy(env["CODACY_API_TOKEN"] as string));
    const report = buildDryRunReport(await source.collect({ repository, branch: "main", headSha }), {
      synthetic: false,
    });
    if (report.completeness !== "complete") {
      return { code: 4, stdout: "", stderr: `apply stopped: the scan is uncertain (${report.reasons.join(", ")})\n` };
    }
    if (findingsDigest(report) !== manifest.findingsDigest) {
      return refuse(["the findings differ from the approved report; run a new dry run"]);
    }

    const sink = (deps.issueSink ?? createIssueSink)(github(env["RINAVI_BOT_APP_TOKEN"]));
    const plan = planSync({ report, issues: await sink.listIssues(), config: config.sync, now });
    const threshold = config.sync.largeImportThreshold;
    const large = report.counts.unique > threshold || plan.resolutions.length > threshold;
    if (large && args.confirm !== report.counts.unique) {
      return refuse([
        `this is a large sync; confirm it with confirm_large_import set to the report's unique count (${report.counts.unique})`,
      ]);
    }

    const outcome = await applyPlan(plan, sink, {
      botLogin: config.sync.botLogin,
      batchSize: config.sync.batchSize,
      ...(deps.sleep ? { sleep: deps.sleep } : {}),
    });
    const summary = { reportId: args.reportId, ...outcome, ...plan.counts };
    let stderr = "";
    createAuditLogger((line) => (stderr += `${line}\n`), { env })({
      action: "codacy-sync.apply",
      actor: env["GITHUB_ACTOR"] as string,
      outcome: outcome.failure ? "error" : "allowed",
      details: { ...summary, failure: outcome.failure ?? "none" },
    });
    return { code: outcome.failure ? 5 : 0, stdout: `${JSON.stringify(summary, null, 2)}\n`, stderr };
  } catch (error) {
    const message = error instanceof Error && error.name === "SinkError" ? error.message : "unexpected error";
    return { code: 5, stdout: "", stderr: `apply failed: ${message}\n` };
  }
}
