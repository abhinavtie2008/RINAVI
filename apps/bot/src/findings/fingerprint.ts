// Identity of a finding across commits: no SHA and no line numbers.
import { createHash } from "node:crypto";

export interface FingerprintInput {
  source: string;
  ruleId: string;
  path: string;
  /** A symbol name or the flagged snippet; tells apart two hits in one file. */
  anchor: string;
}

export function fingerprintFinding(input: FingerprintInput): string {
  const path = input.path.replaceAll("\\", "/").replace(/^(\.\/)+/, "");
  const anchor = input.anchor.replace(/\s+/g, " ").trim();
  // JSON keeps field boundaries, so values cannot be shifted between fields.
  const material = JSON.stringify([input.source, input.ruleId, path, anchor]);
  return `v1:${createHash("sha256").update(material, "utf8").digest("hex")}`;
}
