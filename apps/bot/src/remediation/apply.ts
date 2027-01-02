// Opens the draft PR for a plan an owner has read. The plan is rebuilt from
// main, and must be the same one.
import { createAuditLogger } from "../audit/audit.ts";
import { SinkError } from "../github/issue-sink.ts";
import type { PrSink } from "../github/pr-sink.ts";
import type { PullRequest } from "../github/reader.ts";
import { link, quote } from "../intel/facts.ts";
import { headSha } from "../team/context.ts";
import { buildFixPlan, changeLines, type FixContext, type Plan } from "./plan.ts";

export interface ApplyRequest {
  issue: number;
  planId: string;
  actor: string;
  /** Who started this attempt, which on a re-run is not the actor. */
  triggeringActor: string;
  attempt: string;
  /** The category checks that ran on this plan's files and passed. */
  checksPassed: string[];
  /** Lets an owner open a second PR for the same issue. */
  override: boolean;
  /** Keeps each run's branch apart, so a half-finished one blocks nothing. */
  runId?: string;
}

export interface ApplyResult {
  code: number;
  message: string;
  audit: string;
}
export type Check =
  | { ok: true; plan: Plan; existing: PullRequest | undefined }
  | { ok: false; message: string };

const listed = (users: string[], actor: string) => users.some((u) => u.toLowerCase() === actor.toLowerCase());

/** An open PR of the Bot's own for this issue or finding. Others' markers do not count. */
const duplicateOf = (pulls: PullRequest[], plan: Plan, botLogin: string) =>
  pulls.find((p) => {
    const marker = /<!-- rinavi-bot:fix issue=([0-9]{1,16}) finding=([0-9a-f]{0,64}) -->/.exec(p.body);
    return p.author === botLogin && marker !== null && (Number(marker[1]) === plan.issue || marker[2] === plan.finding);
  });

function body(plan: Plan): string {
  const issue = link(plan.repository, `issues/${plan.issue}`, `#${plan.issue}`);
  return [
    "Draft proposed by RINAVI Bot. A person must review it; the Bot cannot mark it ready, approve or merge it.",
    "",
    "## Source issue",
    `[#${plan.issue}](${issue.url}). It is not closed by this PR.`,
    "",
    "## Rationale",
    "A relative link points at nothing, and exactly one file in the repository has that name.",
    "",
    "## Files changed",
    ...plan.files.map((f) => `- ${quote(f.path)}`),
    "",
    "## Evidence",
    ...changeLines(plan),
    "",
    "## AI involvement",
    "No AI was used. The change comes from a fixed rule.",
    "",
    "## Checks",
    "- doc-links: passed on the patched files (`scripts/check_doc_links.py` in the workflow, before a token existed)",
    "- patch policy (paths, size, link targets only, secret scan): passed",
    "",
    "## Not run",
    "Lint, type checks and unit tests: no code changes. Docker checks: not run.",
    "",
    "## Risk",
    "A file with the same name may not be the document the link meant. Open each new target.",
    "",
    "## Revert",
    "Close this PR and delete its branch. If it was merged by a person, revert that commit.",
    "",
    `<!-- rinavi-bot:fix issue=${plan.issue} finding=${plan.finding} -->`,
  ].join("\n");
}

/** Everything that must hold before an App token is worth creating. */
export async function checkFix(request: ApplyRequest, ctx: FixContext): Promise<Check> {
  const { config } = ctx;
  const no = (message: string): Check => ({ ok: false, message });
  const owner = [request.actor, request.triggeringActor].every(
    (who) => !who.endsWith("[bot]") && listed(config.remediation.owners, who) && listed(config.allowedUsers, who),
  );
  if (!owner) return no("this actor is not a remediation owner");
  if (request.attempt !== "1") return no("a re-run is not accepted: start the workflow again");
  const plan = await buildFixPlan(request.issue, ctx);
  if (!plan.ok) return no(`refused: ${plan.reasons.join("; ")}`);
  if (plan.id !== request.planId) {
    return no("the plan ID does not match: main, the issue or the policy changed. Read the new plan first");
  }
  const existing = duplicateOf(await ctx.reader.listOpenPullRequests(), plan, config.sync.botLogin);
  if (existing && !request.override) return no(`draft PR #${existing.number} already covers this; nothing was opened`);
  return { ok: true, plan, existing };
}

async function write(request: ApplyRequest, ctx: FixContext, sink: PrSink): Promise<{ code: number; message: string }> {
  const checked = await checkFix(request, ctx);
  if (!checked.ok) return { code: 2, message: checked.message };
  const { plan } = checked;
  const missing = plan.category.requiredChecks.filter((name) => !request.checksPassed.includes(name));
  if (missing.length) return { code: 2, message: `required checks have not passed: ${missing.join(", ")}` };
  // Looked at again just before writing.
  if ((await headSha(ctx)) !== plan.baseSha) return { code: 2, message: "main moved: the base is stale" };

  const suffix = request.runId ? `-${request.runId}` : checked.existing ? "-1" : "";
  const branch = `rinavi-bot/fix-${plan.issue}-${plan.id.slice(0, 8)}${suffix}`;
  const title = `docs: repair broken links (#${plan.issue})`;
  try {
    const pull = await sink.openDraft({
      branch,
      baseSha: plan.baseSha,
      files: plan.files.map((f) => ({ path: f.path, content: f.after })),
      commitMessage: `${title}\n\nProposed by RINAVI Bot from plan ${plan.id}. Refs #${plan.issue}.`,
      title,
      body: body(plan),
      protectedPaths: ctx.config.protectedPaths,
    });
    return { code: 0, message: `opened draft PR #${pull.number} ${quote(pull.url)}` };
  } catch (error) {
    if (!(error instanceof SinkError)) throw error;
    return {
      code: 5,
      message:
        `GitHub did not complete the write (${error.kind}). Check the App's permission, and delete the branch ` +
        `${branch} if it was created. Nothing is retried`,
    };
  }
}

export async function applyFix(request: ApplyRequest, ctx: FixContext, sink: PrSink): Promise<ApplyResult> {
  const result = await write(request, ctx, sink);
  let audit = "";
  createAuditLogger((line) => (audit += `${line}\n`), { env: ctx.env })({
    action: "fix.apply",
    actor: request.actor,
    outcome: result.code === 0 ? "allowed" : "denied",
    details: { issue: request.issue },
  });
  return { ...result, audit };
}
