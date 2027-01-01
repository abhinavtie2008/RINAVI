// `security-report`, `dependency-report` and `docs-audit`. Read-only.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { createAuditLogger } from "../audit/audit.ts";
import type { Env } from "../audit/redact.ts";
import { createCodacyClient } from "../codacy/client.ts";
import { type CodacyDeps, TARGET } from "../codacy/command.ts";
import { createCodacySource } from "../codacy/source.ts";
import type { BotConfig } from "../config/config.ts";
import { isCommitSha } from "../evidence/evidence.ts";
import {
  type AuditReader,
  createRepositoryReader,
  type ReaderOptions,
  ReadError,
  type RepositoryReader,
} from "../github/reader.ts";
import { renderReport, type Report } from "../intel/facts.ts";
import { safeOutDir, writeReports } from "../intel/out.ts";
import type { CliResult } from "../run.ts";
import { buildDependencyReport } from "./dependency.ts";
import { auditDocs, readDocs } from "./docs.ts";
import { buildSecurityReport, type Codacy } from "./security.ts";

export const SIGNAL_USAGE =
  "usage: security-report [--out <dir>]\n" +
  "       dependency-report <pr-number> [--out <dir>]\n" +
  "       docs-audit [--link-report <file>] [--pr <number>] [--commit <40-hex>] [--out <dir>]\n";

export interface SignalDeps {
  env?: Env;
  reader?: (options: ReaderOptions) => RepositoryReader;
  checkout?: string;
  fetchImpl?: CodacyDeps["fetchImpl"];
  now?: () => Date;
}

const COMMANDS = ["security-report", "dependency-report", "docs-audit"];
const BRANCH = "main";
const REPOSITORY = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const NUMBER = /^[1-9][0-9]{0,9}$/;

export const isSignalCommand = (name: string | undefined): boolean => COMMANDS.includes(name ?? "");

export function workflowTexts(checkout: string): string[] {
  const dir = join(checkout, ".github", "workflows");
  try {
    // The Bot's own workflows do not count as a scanner being set up.
    return readdirSync(dir)
      .filter((name) => /\.ya?ml$/.test(name) && !name.startsWith("rinavi-bot-"))
      .map((name) => readFileSync(join(dir, name), "utf8"));
  } catch {
    return [];
  }
}

/** The commit the checkout is on, read from .git without running git. */
export function headOf(checkout: string): string | null {
  try {
    const git = join(checkout, ".git");
    const head = readFileSync(join(git, "HEAD"), "utf8").trim();
    if (isCommitSha(head)) return head;
    const ref = /^ref: (refs\/[A-Za-z0-9._/-]+)$/.exec(head)?.[1];
    if (!ref || ref.includes("..")) return null;
    let sha: string | undefined;
    try {
      sha = readFileSync(join(git, ref), "utf8").trim();
    } catch {
      // After a clone or gc the ref may only be in packed-refs.
      sha = readFileSync(join(git, "packed-refs"), "utf8")
        .split("\n")
        .find((line) => line.endsWith(` ${ref}`))
        ?.split(" ")[0];
    }
    return isCommitSha(sha) ? sha : null;
  } catch {
    return null;
  }
}

async function codacySignal(config: BotConfig, deps: SignalDeps, reader: AuditReader): Promise<Codacy> {
  if (!config.codacy.enabled) return { status: "not_run", note: "live reads are off in the Bot's config" };
  const token = deps.env?.["CODACY_API_TOKEN"];
  if (!token) return { status: "not_run", note: "CODACY_API_TOKEN is not set" };
  try {
    const headSha = (await reader.listBranches()).find((b) => b.name === BRANCH)?.sha;
    if (!headSha) return { status: "unknown", note: "the branch head could not be read" };
    const api = createCodacyClient({ token, target: TARGET, ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}) });
    const repository = `${TARGET.organization}/${TARGET.repository}`;
    const result = await createCodacySource(api).collect({ repository, branch: BRANCH, headSha });
    const note = result.reasons.join(", ");
    const status = result.reasons.length === 0 ? "reported" : result.reasons.includes("scan_stale") ? "stale" : "partial";
    return { status, ...(note ? { note } : {}), findings: result.findings };
  } catch {
    return { status: "unknown", note: "Codacy could not be read" };
  }
}

interface Args {
  target: string | undefined;
  options: Map<string, string>;
}

/** Null for anything but the documented arguments. */
function parseArgs(argv: readonly string[]): Args | null {
  const [name, ...rest] = argv;
  const target = name === "dependency-report" ? rest.shift() : undefined;
  if (name === "dependency-report" && !NUMBER.test(target ?? "")) return null;
  const flags = name === "docs-audit" ? ["--out", "--link-report", "--pr", "--commit"] : ["--out"];
  const options = new Map<string, string>();
  for (let i = 0; i < rest.length; i += 2) {
    const [flag = "", value] = [rest[i], rest[i + 1]];
    if (!flags.includes(flag) || value === undefined || options.has(flag)) return null;
    options.set(flag, value);
  }
  const pr = options.get("--pr");
  const commit = options.get("--commit");
  if ((pr !== undefined && !NUMBER.test(pr)) || (commit !== undefined && !isCommitSha(commit))) return null;
  return { target, options };
}

async function docsReport(
  options: Args["options"],
  checkout: string,
  repository: string,
  reader: (RepositoryReader & AuditReader) | undefined,
): Promise<Report | null> {
  const commitSha = options.get("--commit") ?? headOf(checkout);
  if (!commitSha) return null;
  const file = options.get("--link-report");
  const pr = options.get("--pr");
  const linkReport =
    file !== undefined && statSync(file, { throwIfNoEntry: false })?.isFile() ? readFileSync(file, "utf8") : undefined;
  return auditDocs({
    root: checkout,
    docs: readDocs(checkout),
    repository,
    commitSha,
    ...(linkReport === undefined ? {} : { linkReport }),
    ...(reader ? { reader } : {}),
    ...(reader && pr ? { pull: { reader, number: Number(pr) } } : {}),
  });
}

export async function runSignals(argv: readonly string[], config: BotConfig, deps: SignalDeps): Promise<CliResult> {
  const name = argv[0];
  const args = parseArgs(argv);
  if (args === null) return { code: 1, stdout: "", stderr: SIGNAL_USAGE };
  const { target, options } = args;
  const pr = options.get("--pr");

  const env = deps.env ?? {};
  const token = env["GITHUB_TOKEN"];
  const repository = env["GITHUB_REPOSITORY"] || "abhinavtie2008/RINAVI";
  const refuse = (why: string): CliResult => ({ code: 2, stdout: "", stderr: `${why}\n` });
  if (!REPOSITORY.test(repository)) return refuse("GITHUB_REPOSITORY is not owner/name");
  const checkout = deps.checkout ?? process.cwd();
  const out = options.get("--out") ?? join(checkout, "apps", "bot", "bot-report");
  if (!safeOutDir(out, checkout)) return refuse("--out is inside the repository");
  // The documentation audit works offline; the other two need GitHub.
  if (!token && (name !== "docs-audit" || pr !== undefined)) return refuse("GITHUB_TOKEN is not set");
  const reader = token
    ? ((deps.reader ?? createRepositoryReader)({ token, repository }) as RepositoryReader & AuditReader)
    : undefined;

  try {
    let report: Report;
    if (name === "security-report") {
      report = await buildSecurityReport({
        reader: reader!,
        repository,
        branch: BRANCH,
        workflows: workflowTexts(checkout),
        codacy: await codacySignal(config, deps, reader!),
        now: (deps.now ?? (() => new Date()))(),
      });
    } else if (name === "dependency-report") {
      report = await buildDependencyReport(reader!, reader!, repository, Number(target));
    } else {
      const audit = await docsReport(options, checkout, repository, reader);
      if (audit === null) return refuse("the checkout's commit is unknown: pass --commit");
      report = audit;
    }
    const markdown = renderReport(report);
    writeReports(out, { "report.json": `${JSON.stringify(report, null, 2)}\n`, "report.md": markdown });
    let stderr = "";
    createAuditLogger((line) => (stderr += `${line}\n`), { env })({
      action: `${name}.read`,
      actor: env["GITHUB_ACTOR"] ?? "local",
      outcome: "allowed",
      details: { target: target ?? "" },
    });
    return { code: 0, stdout: markdown, stderr };
  } catch (error) {
    return { code: 5, stdout: "", stderr: `${error instanceof ReadError ? error.message : "unexpected error"}\n` };
  }
}
