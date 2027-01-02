import type { Priority, Severity } from "../domain/models.ts";

// An unknown severity is P1 so that it is triaged rather than buried.
const PRIORITY: Record<Severity, Priority> = {
  critical: "P0",
  high: "P1",
  medium: "P2",
  low: "P3",
  info: "P3",
  unknown: "P1",
};

export const priorityFor = (severity: Severity): Priority => PRIORITY[severity];
