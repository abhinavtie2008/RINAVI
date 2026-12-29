// A wholly synthetic sample. The repository, commit and finding do not exist.
import { buildEvidence } from "../evidence/evidence.ts";
import { createMockGitHubReader } from "../github/mock.ts";
import { normaliseCheck, summariseRequired } from "./ci.ts";
import { fingerprintFinding } from "./fingerprint.ts";
import { priorityFor } from "./priority.ts";
import type { Report } from "./report.ts";

const repository = "fixture-owner/synthetic-repo";
const commitSha = "0123456789abcdef0123456789abcdef01234567";

export async function buildFixtureReport(): Promise<Report> {
  const reader = createMockGitHubReader({
    repository,
    checkRuns: {
      [commitSha]: [
        { name: "unit", status: "completed", conclusion: "success" },
        { name: "browser", status: "completed", conclusion: "skipped" },
      ],
    },
    pullRequests: [],
  });
  const runs = await reader.listCheckRuns(repository, commitSha);
  const path = "src/example.ts";
  return {
    schemaVersion: 1,
    mode: "fixture",
    synthetic: true,
    repository,
    commitSha,
    findings: [
      {
        fingerprint: fingerprintFinding({ source: "fixture", ruleId: "sample-rule", path, anchor: "example" }),
        source: "fixture",
        ruleId: "sample-rule",
        title: "Sample finding for offline testing",
        severity: "medium",
        priority: priorityFor("medium"),
        evidence: [buildEvidence({ repository, commitSha, path, startLine: 1, endLine: 3 })],
      },
    ],
    ci: summariseRequired(
      ["unit", "browser", "integration"],
      runs.map((run) => ({ name: run.name, state: normaliseCheck(run) })),
    ),
    notices: ["Synthetic fixture: not a statement about any real repository or CI run."],
  };
}
