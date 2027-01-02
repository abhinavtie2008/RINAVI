// Every check an apply must pass. All of them run before the first write.
import type { BotConfig } from "../config/config.ts";
import type { Env } from "../audit/redact.ts";
import { isCommitSha } from "../evidence/evidence.ts";
import type { WorkflowRun } from "../github/issue-sink.ts";
import type { Identity, Manifest } from "./manifest.ts";

export const DRY_RUN_WORKFLOW = ".github/workflows/rinavi-bot-codacy-dry-run.yml";
export const REPORT_ID = /^(\d{1,20})-([0-9a-f]{12})$/;

const failures = (checks: Array<[boolean, string]>): string[] => checks.filter(([ok]) => !ok).map(([, why]) => why);

/** Checks that need no network. */
export function checkContext(config: BotConfig, env: Env, repository: string, reportId: string): string[] {
  const owners = new Set(config.sync.owners.map((o) => o.toLowerCase()));
  const isOwner = (login: string | undefined) => owners.has((login ?? "").toLowerCase());
  return failures([
    [config.sync.enabled, "config sync.enabled is false: issue sync is switched off"],
    [config.codacy.enabled, "config codacy.enabled is false: live reads are switched off"],
    [env["GITHUB_ACTIONS"] === "true", "apply runs only in GitHub Actions"],
    [env["GITHUB_EVENT_NAME"] === "workflow_dispatch", "apply needs a manual workflow_dispatch"],
    [env["GITHUB_REF"] === "refs/heads/main", "apply runs only on main"],
    [env["GITHUB_REPOSITORY"] === repository, `apply runs only in the repository ${repository}`],
    [isCommitSha(env["GITHUB_SHA"]), "GITHUB_SHA is not a commit SHA"],
    [isOwner(env["GITHUB_ACTOR"]) && isOwner(env["GITHUB_TRIGGERING_ACTOR"]), "the actor is not an allowlisted owner"],
    [REPORT_ID.test(reportId), "the report ID is not valid"],
    [Boolean(env["CODACY_API_TOKEN"]), "CODACY_API_TOKEN is not set"],
    [Boolean(env["GITHUB_TOKEN"]), "GITHUB_TOKEN is not set"],
    // ghs_ is an installation token; personal tokens are ghp_ or github_pat_.
    [(env["RINAVI_BOT_APP_TOKEN"] ?? "").startsWith("ghs_"), "RINAVI_BOT_APP_TOKEN is not an App installation token"],
    [env["RINAVI_BOT_LOGIN"] === config.sync.botLogin, "the App does not match config sync.bot_login"],
  ]);
}

export interface ReportChecks {
  reportId: string;
  manifest: Manifest;
  run: WorkflowRun;
  identity: Identity;
  repository: string;
  headSha: string;
  maxAgeHours: number;
  now: Date;
}

/** Checks that the named dry run is real, recent and still applies. */
export function checkReport(c: ReportChecks): string[] {
  const { manifest, run } = c;
  const age = c.now.getTime() - Date.parse(run.createdAt);
  const runId = REPORT_ID.exec(c.reportId)?.[1] ?? "";
  return failures([
    [
      manifest.kind === "codacy-sync-manifest" &&
        manifest.schemaVersion === 1 &&
        manifest.reportId === c.reportId &&
        manifest.reportId === `${runId}-${String(manifest.findingsDigest).slice(0, 12)}`,
      "the report ID does not match the retained report",
    ],
    [run.path.split("@")[0] === DRY_RUN_WORKFLOW, "the report does not come from the dry-run workflow"],
    [run.event === "workflow_dispatch", "the dry run was not started by hand"],
    [run.status === "completed" && run.conclusion === "success", "the dry run was not successful"],
    [run.headBranch === "main", "the dry run was not on main"],
    [run.repository === c.repository && run.headRepository === c.repository, "the dry run is from another repository"],
    [age >= 0 && age <= c.maxAgeHours * 3_600_000, "the dry run is too old"],
    [run.headSha === c.headSha && manifest.headSha === c.headSha, "main is no longer at the dry run's commit"],
    [manifest.repository === c.repository, "the report names another repository"],
    [manifest.branch === "main", "the report is for another branch"],
    [manifest.completeness === "complete" && manifest.synthetic === false, "the report is not a complete, real scan"],
    [manifest.implementationHash === c.identity.implementationHash, "the implementation changed since the dry run"],
    [manifest.configHash === c.identity.configHash, "the configuration changed since the dry run"],
  ]);
}
