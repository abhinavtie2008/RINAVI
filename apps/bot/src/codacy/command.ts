// `codacy-sync --dry-run` and the argument handling for `--apply`.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createAuditLogger } from "../audit/audit.ts";
import type { Env } from "../audit/redact.ts";
import type { BotConfig } from "../config/config.ts";
import { isCommitSha } from "../evidence/evidence.ts";
import { createIssueSink } from "../github/issue-sink.ts";
import type { CliResult } from "../run.ts";
import { runApply, type SyncDeps } from "../sync/command.ts";
import { buildManifest, currentIdentity } from "../sync/manifest.ts";
import { planSync } from "../sync/plan.ts";
import { type CodacyTarget, createCodacyClient, type FetchLike } from "./client.ts";
import { createFixtureCodacyApi, FIXTURE_REQUEST } from "./fixture.ts";
import { buildDryRunReport, renderMarkdown } from "./report.ts";
import { createCodacySource } from "./source.ts";

export const TARGET: CodacyTarget = { provider: "gh", organization: "abhinavtie2008", repository: "RINAVI" };
const BRANCH = "main";

export const CODACY_USAGE =
  "usage: codacy-sync --dry-run (--fixture | --head-sha <40-hex>) [--out <dir>]\n" +
  "       codacy-sync --apply --report-id <id> --manifest <file> [--confirm-large-import <count>]\n";

export interface CodacyDeps extends SyncDeps {
  env?: Env;
  fetchImpl?: FetchLike;
}

function parseApplyArgs(args: readonly string[]) {
  const values = new Map<string, string>();
  const known = new Set(["--report-id", "--manifest", "--confirm-large-import"]);
  if (args[0] !== "--apply") return null;
  for (let i = 1; i < args.length; i += 2) {
    const [flag = "", value] = [args[i], args[i + 1]];
    if (!known.has(flag) || values.has(flag) || value === undefined) return null;
    values.set(flag, value);
  }
  const reportId = values.get("--report-id");
  const manifestPath = values.get("--manifest");
  const confirm = values.get("--confirm-large-import");
  if (reportId === undefined || manifestPath === undefined) return null;
  if (confirm !== undefined && !/^\d{1,6}$/.test(confirm)) return null;
  return { reportId, manifestPath, confirm: confirm === undefined ? null : Number(confirm) };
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

export async function runCodacySync(
  args: readonly string[],
  config: BotConfig,
  deps: CodacyDeps,
  configPath: string,
): Promise<CliResult> {
  const env = deps.env ?? {};
  const repository = `${TARGET.organization}/${TARGET.repository}`;
  const codacy = (token: string) =>
    createCodacyClient({
      token,
      target: TARGET,
      ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
      ...(deps.sleep ? { sleep: deps.sleep } : {}),
    });
  const apply = parseApplyArgs(args);
  if (apply !== null) return runApply(apply, { config, configPath, env, codacy, repository, deps });

  const options = parseArgs(args);
  if (options === null) return { code: 1, stdout: "", stderr: CODACY_USAGE };

  let api = createFixtureCodacyApi();
  let request = FIXTURE_REQUEST;
  if (!options.fixture) {
    const refuse = (why: string): CliResult => ({ code: 2, stdout: "", stderr: `${why}\n` });
    if (!config.codacy.enabled) return refuse("config codacy.enabled is false: live reads are switched off");
    const token = env["CODACY_API_TOKEN"];
    if (!token) return refuse("CODACY_API_TOKEN is not set");
    api = codacy(token);
    request = { repository, branch: BRANCH, headSha: options.headSha as string };
  }

  const report = buildDryRunReport(await createCodacySource(api).collect(request), { synthetic: options.fixture });
  mkdirSync(options.out, { recursive: true });
  const extra: string[] = [];
  let resolutions = 0;
  if (!options.fixture && report.completeness === "complete") {
    const token = env["GITHUB_TOKEN"];
    if (token && config.sync.botLogin) {
      try {
        // Read-only: only the issue list is requested.
        const issues = await (deps.issueSink ?? createIssueSink)({ token, repository }).listIssues();
        const now = (deps.now ?? (() => new Date()))();
        const plan = planSync({ report, issues, config: config.sync, now });
        const reconciliation = {
          create: plan.creates.length,
          update: plan.updates.length,
          resolve: plan.resolutions.length,
          ...plan.counts,
        };
        report.counts.existingGitHubMatches = plan.counts.matched;
        resolutions = plan.resolutions.length;
        writeFileSync(join(options.out, "reconciliation.json"), `${JSON.stringify(reconciliation, null, 2)}\n`);
        extra.push(
          "## Reconciliation (read-only)",
          "",
          "| Action | Count |",
          "| --- | --- |",
          `| Would create | ${reconciliation.create} |`,
          `| Would update | ${reconciliation.update} |`,
          `| Would resolve | ${reconciliation.resolve} |`,
          `| Unchanged | ${reconciliation.unchanged} |`,
          `| Security findings withheld | ${reconciliation.withheldSecurity} |`,
          `| Absent, total unconfirmed | ${reconciliation.unconfirmedAbsent} |`,
          `| Closed by owner | ${reconciliation.closedByOwner} |`,
          `| Duplicate markers | ${reconciliation.duplicateMarkers} |`,
          "",
        );
      } catch {
        extra.push("Reconciliation: not available (the issue list could not be read).", "");
      }
    }
    const runId = env["GITHUB_RUN_ID"];
    if (runId && /^\d{1,20}$/.test(runId)) {
      const manifest = buildManifest(report, runId, currentIdentity(configPath));
      writeFileSync(join(options.out, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
      extra.push(`Report ID: \`${manifest.reportId}\``, "");
      if (Math.max(manifest.unique, resolutions) > config.sync.largeImportThreshold) {
        extra.push(`Large sync: applying this report also needs confirm_large_import = ${manifest.unique}.`, "");
      }
    }
  }
  const markdown = [renderMarkdown(report), ...extra].join("\n");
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
