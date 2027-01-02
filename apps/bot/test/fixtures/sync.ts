// An in-memory issue tracker and a ready-made dry-run report. No network.
import { type ExistingIssue, type IssueSink, SinkError } from "../../src/github/issue-sink.ts";
import { buildDryRunReport } from "../../src/codacy/report.ts";
import { createCodacySource } from "../../src/codacy/source.ts";
import { parseConfig } from "../../src/config/config.ts";
import { fakeApi, HEAD, issue, page, type Scenario } from "./codacy.ts";

export const BOT = "rinavi-bot-test[bot]";
export const REPOSITORY = "abhinavtie2008/RINAVI";
export const NOW = new Date("2026-03-01T12:00:00Z");

export const style = (id: number, over: Record<string, unknown> = {}) =>
  issue(id, { patternInfo: { id: "rule-s", title: "Rule S", category: "CodeStyle", severityLevel: "Warning" }, ...over });

export async function reportOf(records: unknown[] = [style(1), style(2)], scenario: Scenario = {}) {
  const api = fakeApi({ pages: [page(records, undefined, records.length)], ...scenario });
  const result = await createCodacySource(api).collect({ repository: REPOSITORY, branch: "main", headSha: HEAD });
  return buildDryRunReport(result, { synthetic: false });
}

export function syncConfig(extra = "") {
  const parsed = parseConfig(
    `version: 1\ncodacy: {enabled: true}\nsync:\n  enabled: true\n  bot_login: '${BOT}'\n  owners: [owner-one]\n${extra}`,
  );
  if (!parsed.ok) throw new Error(parsed.errors.join("; "));
  return parsed.config;
}

export function memorySink(seed: ExistingIssue[] = []) {
  const issues: ExistingIssue[] = structuredClone(seed);
  const writes: string[] = [];
  const comments: Array<[number, string]> = [];
  const failures: SinkError[] = [];
  const write = (name: string) => {
    const failure = failures.shift();
    if (failure) throw failure;
    writes.push(name);
  };
  const sink: IssueSink = {
    listIssues: async () => structuredClone(issues),
    listRecentIssues: async () => structuredClone(issues),
    getIssue: async (number) => structuredClone(issues.find((i) => i.number === number) as ExistingIssue),
    listComments: async (number) =>
      comments.filter(([n]) => n === number).map(([, body]) => ({ body, authorLogin: BOT, authorType: "Bot" })),
    ensureLabels: async () => {},
    async createIssue(draft) {
      write("create");
      const number = issues.length + 1;
      issues.push({ number, ...structuredClone(draft), state: "open", authorLogin: BOT, authorType: "Bot", isPullRequest: false });
      return number;
    },
    async updateIssue(number, patch) {
      write("update");
      Object.assign(issues.find((i) => i.number === number) as ExistingIssue, structuredClone(patch));
    },
    async addComment(number, body) {
      write("comment");
      comments.push([number, body]);
    },
  };
  return { sink, issues, writes, comments, failures };
}
