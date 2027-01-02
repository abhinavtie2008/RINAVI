// Daily and weekly reports. Every count covers whole UTC days on the default
// branch and links to the GitHub page it can be checked on.
import type { Issue, Listed } from "../github/reader.ts";
import { capped, type Evidence, type Fact, link, quote, type Report, section, type Section } from "../intel/facts.ts";
import { auditDocs, readDocs } from "../signals/docs.ts";
import { BRANCH, headSha, type TeamContext } from "./context.ts";
import { buildNextTasks } from "./tasks.ts";

export type Period = "daily" | "weekly";
const DAY = 86_400_000;

const day = (time: number) => new Date(time).toISOString().slice(0, 10);

export function windowOf(period: Period, now: Date): { since: string; until: string; name: string } {
  const today = Date.parse(`${now.toISOString().slice(0, 10)}T00:00:00Z`);
  return {
    since: day(today - (period === "daily" ? 1 : 7) * DAY),
    until: day(today - DAY),
    name: `rinavi-report-${period}-${day(today)}`,
  };
}

interface Window {
  since: string;
  until: string;
  has(at: string | null): boolean;
}

const search = (ctx: TeamContext, path: "pulls" | "issues", q: string, label: string): Evidence => ({
  label,
  url: `https://github.com/${ctx.repository}/${path}?${new URLSearchParams({ q })}`,
});

const count = (n: number, cut: boolean, what: string) => `${cut ? "at least " : ""}${n} ${what}`;
const cutNote = (cut: boolean) => (cut ? "The list was cut, so this is incomplete." : undefined);

function merged(ctx: TeamContext, window: Window): Promise<Section> {
  return section("merged", "Merged work", async () => {
    const list = await ctx.reader.listClosedPulls(window.since);
    const done = list.items.filter((p) => p.baseRef === BRANCH && window.has(p.mergedAt));
    const q = `is:pr merged:${window.since}..${window.until} base:${BRANCH}`;
    const total: Fact = {
      text: count(done.length, list.truncated, `pull request(s) merged into ${BRANCH}`),
      evidence: [search(ctx, "pulls", q, "search")],
    };
    const facts = done.map((p) => ({
      text: `#${p.number} ${quote(p.title, 120)}`,
      evidence: [link(ctx.repository, `pull/${p.number}`, `#${p.number}`)],
    }));
    return capped([total, ...facts], cutNote(list.truncated));
  });
}

function openPulls(ctx: TeamContext): Promise<Section> {
  return section("open", "Open pull requests (now)", async () => {
    const list = await ctx.reader.listOpenPullRequests();
    const total: Fact = {
      text: `${list.length} open, ${list.filter((p) => p.draft).length} of them draft`,
      evidence: [search(ctx, "pulls", "is:pr is:open", "search")],
    };
    const facts = list.map((p) => ({
      text: `#${p.number} ${quote(p.title, 120)}${p.draft ? " (draft)" : ""}`,
      evidence: [link(ctx.repository, `pull/${p.number}`, `#${p.number}`)],
    }));
    return capped([total, ...facts]);
  });
}

function movement(ctx: TeamContext, window: Window, list: Listed<Issue>, items: Issue[], who: string): Fact[] {
  const opened = items.filter((i) => window.has(i.createdAt));
  const closed = items.filter((i) => window.has(i.closedAt));
  const range = `${window.since}..${window.until}`;
  return [
    {
      text: count(opened.length, list.truncated, "opened"),
      evidence: [search(ctx, "issues", `is:issue created:${range}${who}`, "search")],
    },
    {
      text: count(closed.length, list.truncated, "closed"),
      evidence: [search(ctx, "issues", `is:issue closed:${range}${who}`, "search")],
    },
  ];
}

function ci(ctx: TeamContext, window: Window): Promise<Section> {
  return section("ci", `CI runs on ${BRANCH}`, async () => {
    const list = await ctx.reader.listBranchRuns(BRANCH, window.since, window.until);
    const states = new Map<string, number>();
    for (const run of list.items) {
      const state = run.conclusion ?? run.status;
      states.set(state, (states.get(state) ?? 0) + 1);
    }
    const page = link(ctx.repository, "actions", "actions");
    const facts = [...states].sort().map(([state, n]) => ({ text: `${quote(state, 30)}: ${n}`, evidence: [page] }));
    // Backticks are for untrusted text; the counts stay readable.
    const plain = facts.map((f) => ({ ...f, text: f.text.replaceAll("`", "") }));
    return capped(plain, cutNote(list.truncated) ?? "Skipped and cancelled runs are not passes.");
  });
}

function security(ctx: TeamContext, window: Window): Promise<Section> {
  return section("security", "Security alerts", async () => {
    if (ctx.publicOutput) {
      return { facts: [], status: "unknown", note: "not published here: this output is public" };
    }
    const sources = [
      { name: "Code scanning", path: "security/code-scanning", read: () => ctx.reader.listCodeAlerts(BRANCH) },
      { name: "Dependabot", path: "security/dependabot", read: () => ctx.reader.listDependabotAlerts() },
    ];
    const facts: Fact[] = [];
    const unread: string[] = [];
    for (const source of sources) {
      try {
        const list = await source.read();
        const fresh = list.items.filter((a) => window.has(a.createdAt)).length;
        facts.push({
          text:
            `${source.name}: ${count(list.items.length, list.truncated, "open alert(s)")}, ` +
            `${fresh} first seen in the window`,
          evidence: [link(ctx.repository, source.path, "alerts")],
        });
      } catch {
        unread.push(source.name);
      }
    }
    const note = unread.length ? `Not read: ${unread.join(", ")}.` : "Alerts closed in the window are not counted.";
    return { facts, note, ...(facts.length ? {} : { status: "unknown" as const }) };
  });
}

/** The number of findings, counting those a long list left out. */
function found(s: Section): string {
  if (s.status === "unknown") return "unknown";
  const hidden = Number(/(?:^| )([0-9]+) more not shown\./.exec(s.note ?? "")?.[1] ?? 0);
  const partial = /Not fully read|were not checked/.test(s.note ?? "");
  const total = `${s.facts.length + hidden} found`;
  return partial ? `at least ${total} (some of it was not read)` : total;
}

function docs(ctx: TeamContext): Promise<Section> {
  return section("docs", "Documentation drift", async () => {
    const head = await headSha(ctx);
    if (ctx.checkoutSha !== head) {
      return { facts: [], status: "unknown", note: `the checkout is not the head of ${BRANCH}` };
    }
    const audit = await auditDocs({
      root: ctx.checkout,
      docs: readDocs(ctx.checkout),
      repository: ctx.repository,
      commitSha: head,
    });
    const tree = link(ctx.repository, `tree/${head}/docs`, "docs");
    return audit.sections.map((s) => ({ text: `${s.title}: ${found(s)}`, evidence: [tree] }));
  });
}

export async function buildTeamReport(period: Period, ctx: TeamContext): Promise<Report> {
  const { since, until } = windowOf(period, ctx.now);
  const window: Window = {
    since,
    until,
    has: (at) => at !== null && at.slice(0, 10) >= since && at.slice(0, 10) <= until,
  };
  const issues = ctx.reader.listIssues("all", since);
  issues.catch(() => {});
  const work = buildNextTasks(ctx);
  const reuse = async (from: string, id: string, title: string): Promise<Section> => {
    const found = (await work).sections.find((s) => s.id === from)!;
    return { ...found, id, title, facts: found.facts.slice(0, id === "upcoming" ? 5 : 100) };
  };
  const sections = await Promise.all([
    merged(ctx, window),
    openPulls(ctx),
    reuse("blocked", "blocked", "Blocked dependencies (now)"),
    section("issues", "Issue movement", async () => {
      const list = await issues;
      return { facts: movement(ctx, window, list, list.items, ""), ...(list.truncated ? { note: cutNote(true)! } : {}) };
    }),
    section("findings", "Synced finding issues", async () => {
      const list = await issues;
      const bot = ctx.config.sync.botLogin;
      if (!bot) return { facts: [], status: "unknown", note: "no Bot App login is configured to identify them" };
      const own = list.items.filter((i) => i.author === bot);
      return movement(ctx, window, list, own, ` author:app/${bot.replace("[bot]", "")}`);
    }),
    ci(ctx, window),
    security(ctx, window),
    docs(ctx),
    reuse("next", "upcoming", "Upcoming tasks"),
  ]);
  return {
    schemaVersion: 1,
    kind: "team-report",
    repository: ctx.repository,
    subject: `${period} ${since}..${until} (UTC) on ${BRANCH}`,
    baseSha: null,
    headSha: null,
    sections,
  };
}
