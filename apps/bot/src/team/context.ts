// What a team command may use: one reader, the checkout and the clock.
import type { Env } from "../audit/redact.ts";
import type { BotConfig } from "../config/config.ts";
import type { AuditReader, RepositoryReader, TeamReader } from "../github/reader.ts";

export const BRANCH = "main";

export interface TeamContext {
  config: BotConfig;
  reader: RepositoryReader & AuditReader & TeamReader;
  repository: string;
  checkout: string;
  /** The commit the checkout is on, if it can be read. */
  checkoutSha: string | null;
  now: Date;
  /** Whether the output can be read by the public, as workflow summaries can. */
  publicOutput: boolean;
  env: Env;
}

export async function headSha(ctx: TeamContext): Promise<string> {
  const head = (await ctx.reader.listBranches()).find((b) => b.name === BRANCH)?.sha;
  if (!head) throw new Error("the branch head could not be read");
  return head;
}
