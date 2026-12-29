// Comment text is untrusted data. Only an exact command on the first line
// parses, and parsing grants nothing: authorisation is a separate step.
import type { ConfigResult } from "../config/config.ts";
import type { BotCommand, CommandName } from "../domain/models.ts";

const COMMAND = /^\/rinavi (status|help)[ \t]*$/;

export function parseCommand(text: string, actor: string): BotCommand | null {
  const match = COMMAND.exec(text.split(/\r?\n/, 1)[0] ?? "");
  return match ? { name: match[1] as CommandName, actor, args: [] } : null;
}

export function authoriseCommand(command: BotCommand, config: ConfigResult): { allowed: boolean; reason: string } {
  if (!config.ok) return { allowed: false, reason: "config is invalid" };
  const actor = command.actor.toLowerCase();
  const listed = config.config.allowedUsers.some((user) => user.toLowerCase() === actor);
  return listed ? { allowed: true, reason: "actor is listed" } : { allowed: false, reason: "actor is not listed" };
}
