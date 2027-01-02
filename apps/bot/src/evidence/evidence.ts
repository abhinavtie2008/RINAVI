import { segment } from "../intel/facts.ts";
import type { EvidenceReference } from "../domain/models.ts";

const SHA = /^[0-9a-f]{40}$/;
const REPOSITORY = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export const isCommitSha = (value: unknown): value is string => typeof value === "string" && SHA.test(value);

export function buildEvidence(input: Omit<EvidenceReference, "url">): EvidenceReference {
  const { repository, commitSha, path, startLine, endLine } = input;
  if (!REPOSITORY.test(repository)) throw new Error("evidence: repository must be owner/name");
  if (!isCommitSha(commitSha)) throw new Error("evidence: a full commit SHA is required");
  const segments = path.split("/");
  if (segments.some((s) => s === "" || s === "." || s === "..")) {
    throw new Error("evidence: path must be a plain repository-relative path");
  }
  if (!Number.isInteger(startLine) || !Number.isInteger(endLine) || startLine < 1 || endLine < startLine) {
    throw new Error("evidence: invalid line range");
  }
  const encoded = segments.map(segment).join("/");
  const url = `https://github.com/${repository}/blob/${commitSha}/${encoded}#L${startLine}-L${endLine}`;
  return { repository, commitSha, path, startLine, endLine, url };
}
