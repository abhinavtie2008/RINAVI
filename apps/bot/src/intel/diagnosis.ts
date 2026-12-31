// Names a likely cause only when the log of a failed step shows it. Two kinds
// of signal, none, or no log all mean "inconclusive". Nothing is re-run.
import { normaliseCheck } from "../findings/ci.ts";
import type { Job, RepositoryReader, Run } from "../github/reader.ts";
import { type Fact, link, quote, type Report, section, type Section, trusted } from "./facts.ts";

export type Cause = "application" | "test" | "runner" | "environment";

// Each pattern is matched against one capped line, so none can backtrack badly.
const SIGNALS: Array<[Cause, RegExp]> = [
  ["test", /AssertionError|✖ failing tests|^FAILED \S+::|\bTests?:? +[1-9]\d* failed\b|\b[1-9]\d* failed, \d+ passed/],
  ["application", /\berror TS\d+:|\bSyntaxError:|\bTypeError: |\bType error:|^Found [1-9]\d* errors?\b|\bImportError: cannot import/],
  ["runner", /runner has received a shutdown signal|lost communication with the server|No space left on device|hosted runner [^.]{0,80}terminated/i],
  ["environment", /ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|Could not resolve host|429 Too Many Requests|503 Service Unavailable|rate limit exceeded/i],
];

const MAX_LINE = 2000;
// A passing test often names the error it expects.
const PASSED = /^\s*(?:✔|✓|ok \d)|\bPASSED\b/;
const STAMP = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z) /;

export interface Signal {
  cause: Cause;
  line: number;
  excerpt: string;
}

export function classifyLog(log: string, windows: Array<[number, number]> = []) {
  const signals: Signal[] = [];
  const found = new Set<Cause>();
  log.split("\n").forEach((raw, index) => {
    const stamp = STAMP.exec(raw);
    const at = stamp ? Date.parse(stamp[1]!) : Number.NaN;
    // Lines outside the failed steps do not count.
    if (windows.length > 0 && !Number.isNaN(at) && !windows.some(([from, to]) => at >= from && at <= to)) return;
    const text = raw.slice(stamp?.[0].length ?? 0, MAX_LINE).replace(/\u001b\[[0-9;]*m/g, "");
    if (PASSED.test(text)) return;
    for (const [cause, pattern] of SIGNALS) {
      if (!pattern.test(text)) continue;
      found.add(cause);
      if (signals.filter((s) => s.cause === cause).length < 2) signals.push({ cause, line: index + 1, excerpt: text });
    }
  });
  const category: Cause | "inconclusive" = found.size === 1 ? [...found][0]! : "inconclusive";
  return { category, signals };
}

/** Step times are whole seconds, so the window is widened by one. */
const windowsOf = (job: Job): Array<[number, number]> =>
  job.steps
    .filter((s) => s.conclusion === "failure" && s.startedAt && s.completedAt)
    .map((s) => [Date.parse(s.startedAt!) - 1000, Date.parse(s.completedAt!) + 1999]);

// GitHub run IDs passed this long ago; pull request numbers will not reach it.
export const RUN_ID_FROM = 1_000_000_000;

async function jobFacts(reader: RepositoryReader, repository: string, run: Run, job: Job): Promise<Fact[]> {
  const page = trusted(repository, job.url, link(repository, `actions/runs/${run.id}`, "job"));
  const state = normaliseCheck(job);
  const failed = job.steps.filter((s) => s.conclusion === "failure");
  const head = `${quote(run.name, 60)} / ${quote(job.name, 80)}: ${state}`;
  if (state !== "failure") return [{ text: head, evidence: [page] }];

  const where = failed.length ? ` in step ${failed.map((s) => quote(s.name, 80)).join(", ")}` : " with no failed step";
  let log;
  try {
    log = await reader.getJobLog(job.id);
  } catch {
    return [{ text: `${head}${where}. Cause inconclusive: the log could not be read`, evidence: [page] }];
  }
  // Without the failed step's time window, an earlier retried error could pass for the cause.
  const windows = windowsOf(job);
  const { category, signals } = windows.length
    ? classifyLog(log.text, windows)
    : { category: "inconclusive" as const, signals: [] };
  const cut = log.truncated ? " (log truncated: only its end was read)" : "";
  const verdict = category === "inconclusive" ? "Cause inconclusive" : `Cause likely ${category}`;
  const step = failed[0];
  return [
    { text: `${head}${where}. ${verdict}${cut}`, evidence: [page] },
    ...signals.map((s) => ({
      text: `${s.cause} signal, log line ${s.line}: ${quote(s.excerpt, 200)}`,
      // A line anchor is only exact for a whole log.
      evidence: [{ label: "log", url: step && !log.truncated ? `${page.url}#step:${step.number}:1` : page.url }],
    })),
  ];
}

export async function diagnoseCi(reader: RepositoryReader, repository: string, target: number): Promise<Report> {
  let runs: Promise<Run[]>;
  let headSha: string;
  if (target >= RUN_ID_FROM) {
    const run = await reader.getWorkflowRun(target);
    runs = Promise.resolve([run]);
    headSha = run.headSha;
  } else {
    headSha = (await reader.getPullRequest(target)).headSha;
    runs = reader.listWorkflowRuns(headSha);
    runs.catch(() => {});
  }

  const sections: Section[] = [
    await section("runs", "Workflow runs", async () =>
      (await runs).map((run) => ({
        text: `${quote(run.name, 60)}: ${normaliseCheck(run)}`,
        evidence: [trusted(repository, run.url, link(repository, `actions/runs/${run.id}`, "run"))],
      })),
    ),
    await section("jobs", "Jobs and failures", async () => {
      const facts: Fact[] = [];
      for (const run of await runs) {
        for (const job of await reader.listJobs(run.id)) {
          facts.push(...(await jobFacts(reader, repository, run, job)));
        }
      }
      return { facts, note: "A likely cause comes from log patterns; read the log before acting on it." };
    }),
  ];

  return {
    schemaVersion: 1,
    kind: "ci-diagnosis",
    repository,
    subject: target >= RUN_ID_FROM ? `run ${target}` : `#${target}`,
    baseSha: null,
    headSha,
    sections,
  };
}
