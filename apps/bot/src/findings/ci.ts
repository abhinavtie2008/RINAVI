// Normalises check runs. "success" needs a completed run that says success;
// everything else, including silence, is something other than success.
import type { CIState, CIStatus } from "../domain/models.ts";

export interface RawCheck {
  status?: string | null | undefined;
  conclusion?: string | null | undefined;
}

const CONCLUSIONS = new Map<string, CIState>([
  ["success", "success"],
  ["failure", "failure"],
  ["timed_out", "failure"],
  ["startup_failure", "failure"],
  ["cancelled", "cancelled"],
  ["skipped", "skipped"],
  ["action_required", "blocked"],
  ["stale", "not_run"],
  // GitHub lets "neutral" satisfy a required check; the Bot does not claim it passed.
  ["neutral", "unknown"],
]);

const OPEN_STATUSES = new Map<string, CIState>([
  ["queued", "pending"],
  ["in_progress", "pending"],
  ["requested", "pending"],
  ["pending", "pending"],
  ["waiting", "blocked"],
]);

export function normaliseCheck(check: RawCheck | undefined): CIState {
  if (check === undefined) return "not_run";
  if (check.status === "completed") return CONCLUSIONS.get(check.conclusion ?? "") ?? "unknown";
  return OPEN_STATUSES.get(check.status ?? "") ?? "unknown";
}

// Higher wins when one name has several runs.
const RANK: Record<CIState, number> = {
  success: 0,
  skipped: 1,
  not_run: 2,
  unknown: 3,
  pending: 4,
  cancelled: 5,
  blocked: 6,
  failure: 7,
};

export interface CISummary {
  allPassed: boolean;
  checks: CIStatus[];
}

export function summariseRequired(required: readonly string[], observed: readonly CIStatus[]): CISummary {
  const checks = required.map((name): CIStatus => {
    const states = observed.filter((c) => c.name === name).map((c) => c.state);
    const worst = states.sort((a, b) => RANK[b] - RANK[a])[0];
    return { name, state: worst ?? "not_run" };
  });
  return { allPassed: checks.length > 0 && checks.every((c) => c.state === "success"), checks };
}
