// Audit records hold flat scalars only, so a webhook payload cannot be logged
// whole by passing the object in.
import type { AuditDetail, AuditRecord } from "../domain/models.ts";
import { type Env, isSensitiveKey, OMITTED, REDACTED, redactText } from "./redact.ts";

const MAX_DETAIL = 500;

export interface AuditOptions {
  env?: Env;
  now?: () => Date;
}

export function createAuditLogger(sink: (line: string) => void, options: AuditOptions = {}) {
  const env = options.env ?? process.env;
  const now = options.now ?? (() => new Date());
  const clean = (text: string): string => redactText(text, env).slice(0, MAX_DETAIL);

  return (entry: Omit<AuditRecord, "timestamp">): AuditRecord => {
    const details: Record<string, AuditDetail> = {};
    for (const [key, value] of Object.entries(entry.details)) {
      let safe: AuditDetail = OMITTED;
      if (isSensitiveKey(key)) safe = REDACTED;
      else if (typeof value === "string") safe = clean(value);
      else if (typeof value === "boolean") safe = value;
      // A number can be a restricted identifier too.
      else if (typeof value === "number") safe = clean(String(value)) === String(value) ? value : REDACTED;
      details[clean(key)] = safe;
    }
    const record: AuditRecord = {
      timestamp: now().toISOString(),
      action: clean(entry.action),
      actor: clean(entry.actor),
      outcome: entry.outcome,
      details,
    };
    sink(JSON.stringify(record));
    return record;
  };
}
