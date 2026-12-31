// Comment text is untrusted data. Only an exact command on the first line
// parses, and parsing grants nothing: authorisation is a separate step.
import type { ConfigResult } from "../config/config.ts";
import type { BotCommand, CommandName } from "../domain/models.ts";

// status and help take nothing; the read commands take exactly one number.
const COMMAND = /^\/rinavi (?:(status|help)|(pr-summary|pr-dependencies|ci-diagnose) ([1-9][0-9]{0,15}))[ \t]*$/;

export function parseCommand(text: string, actor: string): BotCommand | null {
  const match = COMMAND.exec(text.split(/\r?\n/, 1)[0] ?? "");
  if (!match) return null;
  const name = (match[1] ?? match[2]) as CommandName;
  return { name, actor, args: match[3] ? [match[3]] : [] };
}

export function authoriseCommand(command: BotCommand, config: ConfigResult): { allowed: boolean; reason: string } {
  if (!config.ok) return { allowed: false, reason: "config is invalid" };
  const actor = command.actor.toLowerCase();
  const listed = config.config.allowedUsers.some((user) => user.toLowerCase() === actor);
  return listed ? { allowed: true, reason: "actor is listed" } : { allowed: false, reason: "actor is not listed" };
}
