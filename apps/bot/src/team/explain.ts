// `explain`: a number is a pull request or an issue, anything else is a path.
import { ReadError } from "../github/reader.ts";
import { graphAt } from "../intel/command.ts";
import { WANTED } from "../intel/graph.ts";
import { capped, type Fact, link, quote, renderReport, type Report, section } from "../intel/facts.ts";
import { buildPrSummary } from "../intel/summary.ts";
import { ownersOf, readCodeowners } from "./codeowners.ts";
import { headSha, type TeamContext } from "./context.ts";

const shell = (ctx: TeamContext, subject: string, sections: Report["sections"], sha: string | null): Report => ({
  schemaVersion: 1,
  kind: "explain",
  repository: ctx.repository,
  subject,
  baseSha: null,
  headSha: sha,
  sections,
});

async function explainIssue(ctx: TeamContext, number: number): Promise<Report> {
  const page = link(ctx.repository, `issues/${number}`, `#${number}`);
  const facts = section("issue", "Issue (as its author states it)", async () => {
    const issue = await ctx.reader.getIssue(number);
    return [
      { text: `Title: ${quote(issue.title)}`, evidence: [page] },
      { text: `State: ${quote(issue.state, 20)}`, evidence: [page] },
      { text: `Labels: ${quote(issue.labels.join(", ") || "none")}`, evidence: [page] },
      { text: `Assignees: ${quote(issue.assignees.join(", ") || "none")}`, evidence: [page] },
      { text: `Text: ${quote(issue.body.slice(0, 2000), 500)}`, evidence: [page] },
    ];
  });
  return shell(ctx, `#${number}`, [await facts], null);
}

async function explainNumber(ctx: TeamContext, number: number): Promise<string> {
  try {
    return renderReport(await buildPrSummary(ctx.reader, ctx.repository, number));
  } catch (error) {
    if (!(error instanceof ReadError) || error.kind !== "not_found") throw error;
    return renderReport(await explainIssue(ctx, number));
  }
}

async function explainPath(ctx: TeamContext, path: string): Promise<string> {
  const head = await headSha(ctx);
  const page = link(ctx.repository, `commit/${head}`, "commit");
  const clean = path.replace(/\/$/, "");
  const tree = ctx.reader.listTree(head);
  tree.catch(() => {});

  const sections = await Promise.all([
    section("path", "Path", async () => {
      const inside = (await tree).filter((e) => e.path === clean || e.path.startsWith(`${clean}/`));
      if (!inside.length) return { facts: [], status: "none", note: `${quote(path)} is not in the commit.` };
      return [{ text: `${quote(path)}: ${inside.length} file(s)`, evidence: [page] }];
    }),
    section("owners", "Owners", async () => {
      const owners = ownersOf(readCodeowners(ctx.checkout), ctx.config.team, clean);
      if (owners === null) return { facts: [], status: "unknown", note: "CODEOWNERS could not be read" };
      const source = link(ctx.repository, `blob/${head}/.github/CODEOWNERS`, "CODEOWNERS");
      return owners.length ? [{ text: quote(owners.join(", ")), evidence: [source] }] : [];
    }),
    section("relations", "Imports, tests and links", async () => {
      const { graph, excluded } = await graphAt(ctx.reader, ctx.repository, head, ctx.checkout);
      // A folder stands for every file under it.
      const under = (id: string) => id === `file:${clean}` || id.startsWith(`file:${clean}/`);
      const facts: Fact[] = graph.relations
        .filter((r) => r.kind !== "contains" && (under(r.fromId) || under(r.toId)))
        .map((r) => ({
          text: `${quote(r.fromId.slice(5))} ${r.kind} ${quote(r.toId.slice(5))}`,
          evidence: r.evidence.map((e) => ({ label: r.kind, url: e.url })),
        }));
      const read = new Set(graph.entities.map((entity) => entity.id));
      const unread = (await tree).filter((t) => under(`file:${t.path}`) && WANTED.test(t.path) && !read.has(`file:${t.path}`));
      const note = excluded ? `${excluded} file(s) differ from the commit and were left out.` : undefined;
      const result = capped(facts, note);
      return unread.length && !facts.length ? { ...result, status: "unknown" as const } : result;
    }),
  ]);
  return renderReport(shell(ctx, quote(path), sections, head));
}

export const explain = (ctx: TeamContext, target: string): Promise<string> =>
  /^[0-9]+$/.test(target) ? explainNumber(ctx, Number(target)) : explainPath(ctx, target);
