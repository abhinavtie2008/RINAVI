// One handler per command, each a thin wrapper over the module that does the
// work. Nothing here writes to GitHub.
import { join } from "node:path";
import { runCodacySync } from "../codacy/command.ts";
import type { BotCommand, CommandName } from "../domain/models.ts";
import { checksSection } from "../intel/checks.ts";
import { handleCommand } from "../intel/command.ts";
import { buildFixPlan, describePlan } from "../remediation/plan.ts";
import { link, renderReport, section } from "../intel/facts.ts";
import { workflowTexts } from "../signals/command.ts";
import { auditDocs, readDocs } from "../signals/docs.ts";
import { buildSecurityReport } from "../signals/security.ts";
import { BRANCH, headSha, type TeamContext } from "./context.ts";
import { explain } from "./explain.ts";
import { buildTeamReport } from "./report.ts";
import { buildNextTasks, buildTriage } from "./tasks.ts";

export const HELP = [
  "# RINAVI Bot commands",
  "",
  "Comment commands only read. Put one on the first line of an issue or pull request comment.",
  "",
  "- `/rinavi help`",
  "- `/rinavi status`",
  "- `/rinavi next-task`",
  "- `/rinavi explain <number or path>`",
  "- `/rinavi issue-triage`",
  "- `/rinavi security-report`",
  "- `/rinavi codacy-sync --dry-run`",
  "- `/rinavi docs-audit`",
  "- `/rinavi weekly-report`",
  "- `/rinavi fix <issue-number>` (shows the plan; a PR is opened only by the manual workflow)",
  "- `/rinavi pr-summary <number>`, `/rinavi pr-dependencies <number>`, `/rinavi ci-diagnose <number>`",
  "",
].join("\n");

async function status(ctx: TeamContext): Promise<string> {
  const { config, repository } = ctx;
  const source = link(repository, `blob/${BRANCH}/.github/rinavi-bot.yml`, "config");
  const onOff = (on: boolean) => (on ? "on" : "off");
  const settings = section("settings", "Settings", async () =>
    [
      `Write commands: ${onOff(config.writeCommands.enabled)}`,
      `Codacy live reads: ${onOff(config.codacy.enabled)}`,
      `Issue sync: ${onOff(config.sync.enabled)}`,
      `AI: ${onOff(config.ai.enabled)}`,
    ].map((text) => ({ text, evidence: [source] })),
  );
  const counts = section("open", "Open work", async () => {
    const [pulls, issues] = await Promise.all([ctx.reader.listOpenPullRequests(), ctx.reader.listIssues("open")]);
    return [
      { text: `${pulls.length} open pull request(s)`, evidence: [link(repository, "pulls", "pulls")] },
      {
        text: `${issues.truncated ? "at least " : ""}${issues.items.length} open issue(s)`,
        evidence: [link(repository, "issues", "issues")],
      },
    ];
  });
  let head: string | null = null;
  try {
    head = await headSha(ctx);
  } catch {
    head = null;
  }
  const checks = head
    ? checksSection(ctx.reader, repository, head, BRANCH)
    : section("checks", "Checks", async () => Promise.reject(new Error("no head")));
  return renderReport({
    schemaVersion: 1,
    kind: "status",
    repository,
    subject: BRANCH,
    baseSha: null,
    headSha: head,
    sections: await Promise.all([settings, counts, checks]),
  });
}

async function securityReport(ctx: TeamContext): Promise<string> {
  if (ctx.publicOutput) {
    return (
      "# security-report\n\nThe security report is not published here, because this output is public. " +
      "A maintainer can run `security-report` locally.\n"
    );
  }
  const report = await buildSecurityReport({
    reader: ctx.reader,
    repository: ctx.repository,
    branch: BRANCH,
    workflows: workflowTexts(ctx.checkout),
    codacy: { status: "not_run", note: "not read by this command" },
    now: ctx.now,
  });
  return renderReport(report);
}

/** A comment never reaches Codacy; locally the existing dry run decides. */
async function codacyDryRun(ctx: TeamContext): Promise<string> {
  const title = "# codacy-sync --dry-run\n\n";
  if (ctx.publicOutput) {
    return (
      `${title}A comment never calls Codacy. A maintainer can start the ` +
      "`RINAVI Bot Codacy dry run` workflow. No issue is created or changed.\n"
    );
  }
  const out = join(ctx.checkout, "apps", "bot", "codacy-report");
  const args = ["--dry-run", "--head-sha", await headSha(ctx), "--out", out];
  const result = await runCodacySync(args, ctx.config, { env: ctx.env }, "");
  return `${title}${result.code === 0 ? result.stdout : `Not run: ${result.stderr}`}`;
}

async function docsAudit(ctx: TeamContext): Promise<string> {
  if (!ctx.checkoutSha) return "# docs-audit\n\nUnknown: the checkout's commit could not be read.\n";
  const report = await auditDocs({
    root: ctx.checkout,
    docs: readDocs(ctx.checkout),
    repository: ctx.repository,
    commitSha: ctx.checkoutSha,
  });
  return renderReport(report);
}

type Handler = (ctx: TeamContext, args: string[]) => Promise<string>;

/** Shows the plan only. Opening the PR is a separate, manual workflow. */
const fix: Handler = async (ctx, args) => describePlan(await buildFixPlan(Number(args[0]), ctx));

const HANDLERS: ReadonlyMap<CommandName, Handler> = new Map<CommandName, Handler>([
  ["help", async () => HELP],
  ["status", status],
  ["next-task", async (ctx) => renderReport(await buildNextTasks(ctx))],
  ["explain", (ctx, args) => explain(ctx, args[0]!)],
  ["issue-triage", async (ctx) => renderReport(await buildTriage(ctx))],
  ["security-report", securityReport],
  ["codacy-sync", codacyDryRun],
  ["docs-audit", docsAudit],
  ["fix", fix],
  ["weekly-report", async (ctx) => renderReport(await buildTeamReport("weekly", ctx))],
]);

/** The command has already been authorised. */
export async function answer(command: BotCommand, ctx: TeamContext): Promise<string> {
  const handler = HANDLERS.get(command.name);
  if (handler) return handler(ctx, command.args);
  // pr-summary, pr-dependencies and ci-diagnose.
  const result = await handleCommand(command, { ok: true, config: ctx.config }, ctx);
  if (!result.allowed) throw new Error(result.reason);
  return result.markdown;
}
