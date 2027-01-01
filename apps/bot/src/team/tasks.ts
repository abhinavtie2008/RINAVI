// Suggestions about open work, from fixed rules. Nothing is assigned, moved or
// closed.
import type { Issue, PullRequest } from "../github/reader.ts";
import { type Fact, link, listed, quote, type Report, section } from "../intel/facts.ts";
import { moduleOf } from "../intel/summary.ts";
import { ownersOf, readCodeowners } from "./codeowners.ts";
import type { TeamContext } from "./context.ts";

const SUGGESTED = 10;
const BLOCKER = /\b(?:blocked by|depends on):?(?=[ \t]{1,5}#)/gi;
const REFERENCE = /[ \t]{0,5}(?:,[ \t]{0,5})?(?:and[ \t]{1,5}|&[ \t]{0,5})?#([0-9]{1,10})\b/y;
const MENTIONED_PATH = /`([A-Za-z0-9._-]{1,80}(?:\/[A-Za-z0-9._-]{1,80}){1,10}\/?)`/g;

interface Item {
  kind: "Issue" | "PR";
  number: number;
  title: string;
  body: string;
  labels: string[];
  createdOrder: number;
  waitsFor: number[];
  marked: boolean;
}

const report = (ctx: TeamContext, kind: Report["kind"], sections: Report["sections"]): Report => ({
  schemaVersion: 1,
  kind,
  repository: ctx.repository,
  subject: "open work",
  baseSha: null,
  headSha: null,
  sections,
});

const page = (ctx: TeamContext, item: { kind: "Issue" | "PR"; number: number }) =>
  link(ctx.repository, `${item.kind === "PR" ? "pull" : "issues"}/${item.number}`, `#${item.number}`);

/** Every number listed after "blocked by" or "depends on", outside comments. */
function blockersIn(body: string): number[] {
  const text = body.slice(0, 65_536).replace(/<!--[\s\S]*?(-->|$)/g, "");
  const found: number[] = [];
  for (const lead of text.matchAll(BLOCKER)) {
    if (/\bnot[ \t]+$/i.test(text.slice(Math.max(0, lead.index - 8), lead.index))) continue;
    REFERENCE.lastIndex = lead.index + lead[0].length;
    for (let hit = REFERENCE.exec(text); hit; hit = REFERENCE.exec(text)) found.push(Number(hit[1]));
  }
  return found;
}

const fromIssue = (i: Issue, open: ReadonlySet<number>): Item => ({
  kind: "Issue",
  number: i.number,
  title: i.title,
  body: i.body,
  labels: i.labels,
  createdOrder: i.number,
  waitsFor: [...new Set(blockersIn(i.body))].filter((n) => n !== i.number && open.has(n)),
  marked: i.labels.some((l) => l.toLowerCase() === "blocked"),
});

function fromPull(p: PullRequest, pulls: PullRequest[], open: ReadonlySet<number>, repository: string): Item {
  // A branch stacked on another open pull request waits for it. A fork's branch
  // of the same name is someone else's.
  const below = pulls.filter(
    (other) =>
      other.number !== p.number && other.headRepository === repository && other.headRef === p.baseRef && p.baseRef !== "main",
  );
  const waits = [...below.map((other) => other.number), ...blockersIn(p.body).filter((n) => open.has(n))];
  const labels = p.labels ?? [];
  return {
    kind: "PR",
    number: p.number,
    title: p.title,
    body: p.body,
    labels,
    createdOrder: p.number,
    waitsFor: [...new Set(waits)].filter((n) => n !== p.number),
    marked: p.draft || labels.some((l) => l.toLowerCase() === "blocked"),
  };
}

async function openWork(ctx: TeamContext): Promise<{ items: Item[]; cut: boolean }> {
  const [issues, pulls] = await Promise.all([ctx.reader.listIssues("open"), ctx.reader.listOpenPullRequests()]);
  const open = new Set([...issues.items.map((i) => i.number), ...pulls.map((p) => p.number)]);
  return {
    items: [...issues.items.map((i) => fromIssue(i, open)), ...pulls.map((p) => fromPull(p, pulls, open, ctx.repository))],
    cut: issues.truncated,
  };
}

const ready = (item: Item) => !item.marked && item.waitsFor.length === 0;

/** Priority label, then how much it unblocks, then age. */
function ranked(items: Item[], priorities: string[]): Item[] {
  const urgency = (item: Item) => {
    const ranks = item.labels.map((l) => priorities.findIndex((p) => p.toLowerCase() === l.toLowerCase()));
    return Math.min(priorities.length, ...ranks.filter((r) => r >= 0));
  };
  const unblocks = (item: Item) => items.filter((other) => other.waitsFor.includes(item.number)).length;
  return items
    .filter(ready)
    .sort((a, b) => urgency(a) - urgency(b) || unblocks(b) - unblocks(a) || a.createdOrder - b.createdOrder);
}

async function pathsOf(ctx: TeamContext, item: Item): Promise<string[]> {
  if (item.kind === "PR") return (await ctx.reader.listFiles(item.number)).map((f) => f.path);
  return [...item.body.slice(0, 20_000).matchAll(MENTIONED_PATH)].map((m) => m[1]!).slice(0, 20);
}

async function describe(ctx: TeamContext, item: Item, codeowners: string | null): Promise<Fact> {
  let area = "";
  try {
    const paths = await pathsOf(ctx, item);
    if (paths.length) {
      const areas = [...new Set(paths.map(moduleOf))].slice(0, 5);
      const owners = [...new Set(paths.flatMap((p) => ownersOf(codeowners, ctx.config.team, p) ?? []))].slice(0, 5);
      const unread = codeowners === null ? "unknown" : "none listed";
      area = `; areas ${quote(areas.join(", "))}, owners ${quote(owners.join(", ") || unread)}`;
    }
  } catch {
    area = "; areas unknown";
  }
  const known = ctx.config.team.priorityLabels.map((p) => p.toLowerCase());
  const priority = item.labels.filter((l) => known.includes(l.toLowerCase()));
  return {
    text:
      `${item.kind} #${item.number} ${quote(item.title, 120)}: ` +
      `${priority.length ? `priority ${quote(priority.join(", "), 40)}` : "no priority label"}${area}`,
    evidence: [page(ctx, item)],
  };
}

export async function buildNextTasks(ctx: TeamContext): Promise<Report> {
  const work = openWork(ctx);
  work.catch(() => {});
  const blocked = section("blocked", "Blocked", async () => {
    const { items, cut } = await work;
    const facts = items
      .filter((i) => i.waitsFor.length > 0 || (i.marked && i.labels.some((l) => l.toLowerCase() === "blocked")))
      .map((i) => ({
        text: `${i.kind} #${i.number} is blocked${i.waitsFor.length ? ` by ${i.waitsFor.map((n) => `#${n}`).join(", ")}` : " (label)"}`,
        evidence: [page(ctx, i)],
      }));
    return listed(facts, cut);
  });
  const next = section("next", "Suggested next", async () => {
    const { items, cut } = await work;
    const codeowners = readCodeowners(ctx.checkout);
    const top = ranked(items, ctx.config.team.priorityLabels).slice(0, SUGGESTED);
    const facts = await Promise.all(top.map((item) => describe(ctx, item, codeowners)));
    const how = "Suggestions only: nothing is assigned, moved or closed, and merge rules are unchanged.";
    if (!cut) return { facts, note: how };
    const note = `${how} The issue list was cut, so this is incomplete and a blocker may be missed.`;
    return { facts, note, ...(facts.length ? {} : { status: "unknown" as const }) };
  });
  return report(ctx, "next-tasks", await Promise.all([next, blocked]));
}

const normalised = (title: string) => title.toLowerCase().replace(/\s+/g, " ").trim();

export async function buildTriage(ctx: TeamContext): Promise<Report> {
  const list = ctx.reader.listIssues("open");
  list.catch(() => {});
  const flagged = (id: string, title: string, pick: (i: Issue) => boolean) =>
    section(id, title, async () => {
      const { items, truncated } = await list;
      const facts = items.filter(pick).map((i) => ({
        text: `#${i.number} ${quote(i.title, 120)}`,
        evidence: [page(ctx, { kind: "Issue", number: i.number })],
      }));
      return listed(facts, truncated);
    });
  const cutoff = ctx.now.getTime() - ctx.config.team.staleDays * 86_400_000;
  const duplicates = section("duplicates", "Possible duplicates (same title)", async () => {
    const titles = new Map<string, number[]>();
    const { items, truncated } = await list;
    for (const i of items) {
      const key = normalised(i.title);
      titles.set(key, [...(titles.get(key) ?? []), i.number]);
    }
    const facts = [...titles]
      .filter(([, numbers]) => numbers.length > 1)
      .map(([title, numbers]) => ({
        text: `${numbers.map((n) => `#${n}`).join(", ")} share ${quote(title, 120)}`,
        evidence: numbers.slice(0, 5).map((n) => page(ctx, { kind: "Issue", number: n })),
      }));
    return listed(facts, truncated);
  });
  return report(
    ctx,
    "issue-triage",
    await Promise.all([
      flagged("unlabelled", "No label", (i) => i.labels.length === 0),
      flagged("unassigned", "No assignee", (i) => i.assignees.length === 0),
      flagged("stale", `No activity for ${ctx.config.team.staleDays} days`, (i) => Date.parse(i.updatedAt) < cutoff),
      duplicates,
    ]),
  );
}
