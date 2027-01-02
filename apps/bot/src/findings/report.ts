// The report shape and its strict validator.
import { CI_STATES, type Finding, SEVERITIES } from "../domain/models.ts";
import { buildEvidence, isCommitSha } from "../evidence/evidence.ts";
import { type CISummary, summariseRequired } from "./ci.ts";
import { priorityFor } from "./priority.ts";

export interface Report {
  schemaVersion: 1;
  mode: "fixture";
  synthetic: true;
  repository: string;
  commitSha: string;
  findings: Finding[];
  ci: CISummary;
  notices: string[];
}

type Obj = Record<string, unknown>;

const isObj = (value: unknown): value is Obj =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const hasExactly = (value: unknown, keys: string[]): value is Obj =>
  isObj(value) && Object.keys(value).sort().join() === [...keys].sort().join();
const isText = (value: unknown): value is string => typeof value === "string" && value.length > 0;

function validEvidence(value: unknown, report: Obj): boolean {
  if (!hasExactly(value, ["repository", "commitSha", "path", "startLine", "endLine", "url"])) return false;
  if (value["repository"] !== report["repository"] || value["commitSha"] !== report["commitSha"]) return false;
  try {
    const { url, ...rest } = value;
    return buildEvidence(rest as unknown as Parameters<typeof buildEvidence>[0]).url === url;
  } catch {
    return false;
  }
}

function validFinding(value: unknown, report: Obj): boolean {
  const keys = ["fingerprint", "source", "ruleId", "title", "severity", "priority", "evidence"];
  if (!hasExactly(value, keys)) return false;
  const severity = SEVERITIES.find((s) => s === value["severity"]);
  const evidence = value["evidence"];
  return (
    severity !== undefined &&
    value["priority"] === priorityFor(severity) &&
    /^v1:[0-9a-f]{64}$/.test(String(value["fingerprint"])) &&
    isText(value["source"]) &&
    isText(value["ruleId"]) &&
    isText(value["title"]) &&
    Array.isArray(evidence) &&
    evidence.length > 0 &&
    evidence.every((item) => validEvidence(item, report))
  );
}

function validCi(value: unknown): boolean {
  if (!hasExactly(value, ["allPassed", "checks"]) || !Array.isArray(value["checks"])) return false;
  const checks = value["checks"];
  const wellFormed = checks.every(
    (c) => hasExactly(c, ["name", "state"]) && isText(c["name"]) && CI_STATES.some((s) => s === c["state"]),
  );
  if (!wellFormed) return false;
  const typed = checks as CISummary["checks"];
  return value["allPassed"] === summariseRequired(typed.map((c) => c.name), typed).allPassed;
}

/** Returns the problems found; an empty list means the report is valid. */
export function validateReport(value: unknown): string[] {
  const keys = ["schemaVersion", "mode", "synthetic", "repository", "commitSha", "findings", "ci", "notices"];
  if (!hasExactly(value, keys)) return ["report has missing or unknown fields"];
  const errors: string[] = [];
  if (value["schemaVersion"] !== 1) errors.push("schemaVersion must be 1");
  if (value["mode"] !== "fixture" || value["synthetic"] !== true) errors.push("only synthetic fixture reports exist");
  if (!isText(value["repository"]) || !isCommitSha(value["commitSha"])) errors.push("repository or commitSha invalid");
  const findings = value["findings"];
  if (!Array.isArray(findings) || !findings.every((f) => validFinding(f, value))) errors.push("findings invalid");
  if (!validCi(value["ci"])) errors.push("ci invalid or inconsistent");
  const notices = value["notices"];
  if (!Array.isArray(notices) || !notices.every(isText)) errors.push("notices invalid");
  return errors;
}
