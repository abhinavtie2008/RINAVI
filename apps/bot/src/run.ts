import { createAuditLogger } from "./audit/audit.ts";
import { CODACY_USAGE, type CodacyDeps, runCodacySync } from "./codacy/command.ts";
import { loadConfigFile } from "./config/config.ts";
import { buildFixtureReport } from "./findings/fixture.ts";
import { validateReport } from "./findings/report.ts";

export interface CliResult {
  code: number;
  stdout: string;
  stderr: string;
}

const USAGE = `usage: status --fixture\n${CODACY_USAGE}`;

export async function runCli(
  argv: readonly string[],
  configPath: string,
  deps: CodacyDeps = {},
): Promise<CliResult> {
  const isStatus = argv.length === 2 && argv[0] === "status" && argv[1] === "--fixture";
  if (!isStatus && argv[0] !== "codacy-sync") {
    return { code: 1, stdout: "", stderr: USAGE };
  }
  const config = loadConfigFile(configPath);
  if (!config.ok) {
    return { code: 2, stdout: "", stderr: `config rejected: ${config.errors.join("; ")}\n` };
  }
  if (argv[0] === "codacy-sync") return runCodacySync(argv.slice(1), config.config, deps, configPath);
  const report = await buildFixtureReport();
  const errors = validateReport(report);
  if (errors.length > 0) return { code: 3, stdout: "", stderr: `invalid report: ${errors.join("; ")}\n` };

  let stderr = "";
  createAuditLogger((line) => (stderr += `${line}\n`))({
    action: "status.fixture",
    actor: "local",
    outcome: "allowed",
    details: { findings: report.findings.length },
  });
  return { code: 0, stdout: `${JSON.stringify(report, null, 2)}\n`, stderr };
}
