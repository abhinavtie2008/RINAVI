// Provider-neutral models. Nothing here names a vendor's wire format.

export const SEVERITIES = ["critical", "high", "medium", "low", "info", "unknown"] as const;
export type Severity = (typeof SEVERITIES)[number];

export type Priority = "P0" | "P1" | "P2" | "P3";

export const CI_STATES = [
  "success",
  "failure",
  "cancelled",
  "skipped",
  "blocked",
  "not_run",
  "queued",
  "in_progress",
  "unknown",
] as const;
export type CIState = (typeof CI_STATES)[number];

export interface CIStatus {
  name: string;
  state: CIState;
}

export interface EvidenceReference {
  repository: string;
  commitSha: string;
  path: string;
  startLine: number;
  endLine: number;
  url: string;
}

export interface Finding {
  fingerprint: string;
  source: string;
  ruleId: string;
  title: string;
  severity: Severity;
  priority: Priority;
  evidence: EvidenceReference[];
}

export interface RepositoryEntity {
  id: string;
  kind: "file" | "module" | "symbol" | "workflow" | "document";
  name: string;
  path?: string;
}

export interface RepositoryRelation {
  kind: "contains" | "imports" | "calls" | "tests" | "documents";
  fromId: string;
  toId: string;
  evidence: EvidenceReference[];
}

export type CommandName =
  | "help"
  | "status"
  | "next-task"
  | "explain"
  | "issue-triage"
  | "security-report"
  | "codacy-sync"
  | "docs-audit"
  | "weekly-report"
  | "pr-summary"
  | "pr-dependencies"
  | "ci-diagnose";

export interface BotCommand {
  name: CommandName;
  actor: string;
  args: string[];
}

export type AuditDetail = string | number | boolean;

export interface AuditRecord {
  timestamp: string;
  action: string;
  actor: string;
  outcome: "allowed" | "denied" | "error";
  details: Record<string, AuditDetail>;
}

export interface RemediationProposal {
  findingFingerprint: string;
  summary: string;
  paths: string[];
  requiresHumanApproval: true;
}
