// Comment text is untrusted data. Only an exact command on the first line
// parses, and parsing grants nothing: authorisation is a separate step.
import type { ConfigResult } from "../config/config.ts";
import type { BotCommand, CommandName } from "../domain/models.ts";

const LINE = /^\/rinavi ([a-z-]{1,20})(?: ([^ \t]{1,200}))?[ \t]*$/;
const NUMBER = /^[1-9][0-9]{0,15}$/;
const PATH = /^[A-Za-z0-9._/-]{1,200}$/;

/** The one accepted argument in its normal form, or null. */
type Argument = (raw: string | undefined) => string[] | null;

const none: Argument = (raw) => (raw === undefined ? [] : null);
const number: Argument = (raw) => (raw !== undefined && NUMBER.test(raw) ? [raw] : null);
const dryRun: Argument = (raw) => (raw === "--dry-run" ? [raw] : null);
/** A pull request or issue number, or a path inside the repository. */
const target: Argument = (raw) => {
  if (raw === undefined) return null;
  if (/^#?[0-9]+$/.test(raw)) return number(raw.replace("#", ""));
  const plain = PATH.test(raw) && !raw.startsWith("/") && !raw.startsWith("-") && !raw.split("/").includes("..");
  return plain ? [raw] : null;
};

const GRAMMAR: ReadonlyMap<string, Argument> = new Map<CommandName, Argument>([
  ["help", none],
  ["status", none],
  ["next-task", none],
  ["explain", target],
  ["issue-triage", none],
  ["security-report", none],
  ["codacy-sync", dryRun],
  ["docs-audit", none],
  ["weekly-report", none],
  ["pr-summary", number],
  ["pr-dependencies", number],
  ["ci-diagnose", number],
  ["fix", number],
]);

export function parseCommand(text: string, actor: string): BotCommand | null {
  const match = LINE.exec(text.split(/\r?\n/, 1)[0] ?? "");
  const name = match?.[1] ?? "";
  const args = GRAMMAR.get(name)?.(match?.[2]) ?? null;
  return args === null ? null : { name: name as CommandName, actor, args };
}

/** A comment only ever reads, `fix` included. Who may ask is the configured policy. */
export function authoriseCommand(command: BotCommand, config: ConfigResult): { allowed: boolean; reason: string } {
  if (!config.ok) return { allowed: false, reason: "config is invalid" };
  if (config.config.commands.readAccess === "disabled") return { allowed: false, reason: "commands are disabled" };
  const actor = command.actor.toLowerCase();
  const listed = config.config.allowedUsers.some((user) => user.toLowerCase() === actor);
  return listed ? { allowed: true, reason: "actor is listed" } : { allowed: false, reason: "actor is not listed" };
}
