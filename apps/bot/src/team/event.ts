// An `issue_comment` event. The comment is untrusted: it is only ever matched
// against the grammar, and it is never echoed, run or passed to a model.
import { authoriseCommand, parseCommand } from "../commands/commands.ts";
import { answer } from "./answer.ts";
import type { TeamContext } from "./context.ts";

export interface EventResult {
  outcome: "answered" | "denied" | "rejected" | "ignored" | "duplicate";
  markdown?: string;
  /** Marks this delivery as handled. Refusals are not kept. */
  name?: string;
}

interface Comment {
  id: number;
  body: string;
  login: string;
  type: string;
}

const obj = (v: unknown): Record<string, unknown> =>
  typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {};

function commentOf(event: unknown, repository: string): Comment | null {
  const root = obj(event);
  const comment = obj(root["comment"]);
  const user = obj(comment["user"]);
  const { id, body } = comment;
  const { login, type } = user;
  const here = obj(root["repository"])["full_name"] === repository;
  if (root["action"] !== "created" || !here || !Number.isSafeInteger(id) || Number(id) <= 0) return null;
  if (typeof body !== "string" || typeof login !== "string") return null;
  return { id: Number(id), body, login, type: String(type) };
}

/** The Bot's own comments and other bots never get a reply, so nothing loops. */
const fromBot = (c: Comment, botLogin: string): boolean =>
  c.type === "Bot" || c.login.endsWith("[bot]") || c.login === botLogin || c.body.includes("<!-- rinavi-bot");

export async function handleEvent(event: unknown, ctx: TeamContext): Promise<EventResult> {
  const comment = commentOf(event, ctx.repository);
  if (!comment || fromBot(comment, ctx.config.sync.botLogin)) return { outcome: "ignored" };
  if (!/^\/rinavi([ \t\r\n]|$)/.test(comment.body)) return { outcome: "ignored" };
  const name = `rinavi-command-${comment.id}`;
  const command = parseCommand(comment.body, comment.login);
  if (!command) {
    return { outcome: "rejected", markdown: "Unknown or malformed command. See `/rinavi help`.\n" };
  }
  // Before any read, so an unlisted account costs no API calls.
  const decision = authoriseCommand(command, { ok: true, config: ctx.config });
  if (!decision.allowed) {
    const markdown =
      "This account is not allowed to use commands: see `allowed_users` in `.github/rinavi-bot.yml`. " +
      "Nothing was read or changed.\n";
    return { outcome: "denied", markdown };
  }
  // If the history cannot be read this throws, rather than answering twice.
  if (await ctx.reader.hasArtifact(name)) return { outcome: "duplicate" };
  return { outcome: "answered", name, markdown: await answer(command, ctx) };
}
