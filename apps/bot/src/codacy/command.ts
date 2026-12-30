// `codacy-sync --dry-run`. There is no other mode.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createAuditLogger } from "../audit/audit.ts";
import type { Env } from "../audit/redact.ts";
import type { BotConfig } from "../config/config.ts";
import { isCommitSha } from "../evidence/evidence.ts";
import type { CliResult } from "../run.ts";
import { type CodacyTarget, createCodacyClient, type FetchLike } from "./client.ts";
import { createFixtureCodacyApi, FIXTURE_REQUEST } from "./fixture.ts";
import { buildDryRunReport, renderMarkdown } from "./report.ts";
import { createCodacySource } from "./source.ts";

const TARGET: CodacyTarget = { provider: "gh", organization: "abhinavtie2008", repository: "RINAVI" };
const BRANCH = "main";

export const CODACY_USAGE = "usage: codacy-sync --dry-run (--fixture | --head-sha <40-hex>) [--out <dir>]\n";

export interface CodacyDeps {
  env?: Env;
  fetchImpl?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
}

function parseArgs(args: readonly string[]) {
  let dryRun = false;
  let fixture = false;
  let headSha: string | undefined;
  let out = "codacy-report";
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--dry-run") dryRun = true;
    else if (arg === "--fixture") fixture = true;
    else if (arg === "--head-sha" && args[i + 1] !== undefined) headSha = args[++i];
    else if (arg === "--out" && args[i + 1] !== undefined) out = args[++i] as string;
    else return null;
  }
  const oneSource = fixture ? headSha === undefined : isCommitSha(headSha);
  return dryRun && oneSource ? { fixture, headSha, out } : null;
}

export async function runCodacySync(args: readonly string[], config: BotConfig, deps: CodacyDeps): Promise<CliResult> {
  const options = parseArgs(args);
  if (options === null) return { code: 1, stdout: "", stderr: CODACY_USAGE };
  const env = deps.env ?? {};

  let api = createFixtureCodacyApi();
  let request = FIXTURE_REQUEST;
  if (!options.fixture) {
    const refuse = (why: string): CliResult => ({ code: 2, stdout: "", stderr: `${why}\n` });
    if (!config.codacy.enabled) return refuse("config codacy.enabled is false: live reads are switched off");
    const token = env["CODACY_API_TOKEN"];
    if (!token) return refuse("CODACY_API_TOKEN is not set");
    api = createCodacyClient({
      token,
      target: TARGET,
      ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
      ...(deps.sleep ? { sleep: deps.sleep } : {}),
    });
    const repository = `${TARGET.organization}/${TARGET.repository}`;
    request = { repository, branch: BRANCH, headSha: options.headSha as string };
  }

  const report = buildDryRunReport(await createCodacySource(api).collect(request), { synthetic: options.fixture });
  const markdown = renderMarkdown(report);
  mkdirSync(options.out, { recursive: true });
  writeFileSync(join(options.out, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(join(options.out, "summary.md"), markdown);

  let stderr = "";
  createAuditLogger((line) => (stderr += `${line}\n`), { env })({
    action: "codacy-sync.dry-run",
    actor: "local",
    outcome: report.completeness === "complete" ? "allowed" : "error",
    details: { completeness: report.completeness, unique: report.counts.unique, fetched: report.counts.fetched },
  });
  // 4 makes an uncertain result fail a CI step instead of looking finished.
  return { code: report.completeness === "complete" ? 0 : 4, stdout: markdown, stderr };
}
