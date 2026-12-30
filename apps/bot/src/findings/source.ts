// The provider interface for finding sources. Sources only read.
import type { Finding } from "../domain/models.ts";

export interface SourceRequest {
  repository: string;
  branch: string;
  /** The commit at the head of the branch, as GitHub has it. */
  headSha: string;
}

export interface SourceFinding {
  finding: Finding;
  stableId: string | null;
  tool: string;
  category: string;
  path: string;
  line: number;
  status: "open";
  /** The commit the provider says introduced it. Not a first-seen date. */
  introducedSha: string | null;
  introducedAt: string | null;
}

export interface SourceResult {
  source: string;
  repository: string;
  branch: string;
  headSha: string;
  analysedCommit: string | null;
  /** Why the result cannot be relied on. Empty means complete. */
  reasons: string[];
  pagination: { complete: boolean; pages: number; reportedTotal: number | null };
  fetched: number;
  duplicates: number;
  skipped: Record<string, number>;
  unsupported: Record<string, number>;
  findings: SourceFinding[];
}

export interface FindingSource {
  collect(request: SourceRequest): Promise<SourceResult>;
}
