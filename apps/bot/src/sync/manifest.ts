// What a dry run retains: counts and hashes, no finding details, because the
// repository is public. Apply rescans and must reproduce the digest.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import type { DryRunReport } from "../codacy/report.ts";

const sha256 = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");

export interface Identity {
  implementationHash: string;
  configHash: string;
}

export function currentIdentity(configPath: string): Identity {
  const source = fileURLToPath(new URL("..", import.meta.url));
  const files = readdirSync(source, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
  files.push(fileURLToPath(new URL("../../package-lock.json", import.meta.url)));
  const parts = files
    .map((file) => [relative(source, file).replaceAll("\\", "/"), sha256(readFileSync(file, "utf8"))])
    .sort(([a = ""], [b = ""]) => (a < b ? -1 : 1));
  return { implementationHash: sha256(JSON.stringify(parts)), configHash: sha256(readFileSync(configPath, "utf8")) };
}

export const findingsDigest = (report: DryRunReport): string => sha256(JSON.stringify(report.findings));

export function buildManifest(report: DryRunReport, runId: string, identity: Identity) {
  const digest = findingsDigest(report);
  return {
    schemaVersion: 1,
    kind: "codacy-sync-manifest",
    reportId: `${runId}-${digest.slice(0, 12)}`,
    repository: report.repository,
    branch: report.branch,
    headSha: report.headSha,
    completeness: report.completeness,
    synthetic: report.synthetic,
    unique: report.counts.unique,
    findingsDigest: digest,
    ...identity,
  };
}

export type Manifest = ReturnType<typeof buildManifest>;
