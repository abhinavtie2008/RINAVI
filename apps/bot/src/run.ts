import { createAuditLogger } from "./audit/audit.ts";
import { CODACY_USAGE, type CodacyDeps, runCodacySync } from "./codacy/command.ts";
import { loadConfigFile } from "./config/config.ts";
import { INTEL_USAGE, type IntelDeps, isIntelCommand, runIntel } from "./intel/command.ts";
import { isSignalCommand, runSignals, SIGNAL_USAGE, type SignalDeps } from "./signals/command.ts";
import { buildFixtureReport } from "./findings/fixture.ts";
import { validateReport } from "./findings/report.ts";
import { FIX_USAGE, type FixDeps, runFix } from "./remediation/command.ts";
import { isTeamCommand, runTeam, TEAM_USAGE, type TeamDeps } from "./team/command.ts";

export interface CliResult {
  code: number;
  stdout: string;
  stderr: string;
}

const USAGE = `usage: status --fixture\n${CODACY_USAGE}${INTEL_USAGE}${SIGNAL_USAGE}${TEAM_USAGE}${FIX_USAGE}`;

export async function runCli(
  argv: readonly string[],
  configPath: string,
  deps: CodacyDeps & IntelDeps & SignalDeps & TeamDeps & FixDeps = {},
): Promise<CliResult> {
  const isStatus = argv.length === 2 && argv[0] === "status" && argv[1] === "--fixture";
  if (!isStatus && argv[0] !== "codacy-sync" && !isIntelCommand(argv[0]) && !isSignalCommand(argv[0]) && !isTeamCommand(argv[0]) && argv[0] !== "fix") {
    return { code: 1, stdout: "", stderr: USAGE };
  }
  const config = loadConfigFile(configPath);
  if (!config.ok) {
    return { code: 2, stdout: "", stderr: `config rejected: ${config.errors.join("; ")}\n` };
  }
  if (argv[0] === "codacy-sync") return runCodacySync(argv.slice(1), config.config, deps, configPath);
  if (isIntelCommand(argv[0])) return runIntel(argv, deps);
  if (isSignalCommand(argv[0])) return runSignals(argv, config.config, deps);
  if (isTeamCommand(argv[0])) return runTeam(argv, config.config, deps);
  if (argv[0] === "fix") return runFix(argv, config.config, deps);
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
