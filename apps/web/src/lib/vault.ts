import { apiFetch, apiUpload } from "./api";

export type DocumentStatus =
  | "quarantined"
  | "processing"
  | "processed"
  | "needs_attention"
  | "rejected";

export type DocumentRecord = {
  id: string;
  original_filename: string;
  content_type: string;
  size_bytes: number;
  status: DocumentStatus;
  classification: string | null;
  note: string | null;
  created_at: string;
  processed_at: string | null;
};

// One value RINAVI picked out of a processed document. `locator` says where in
// the text it came from ("line 3") and `confidence` is "high" or "low".
export type ExtractedField = {
  id: string;
  field_key: string;
  value: string;
  confidence: string;
  locator: string;
};

export type ConsentRecord = {
  id: string;
  purpose: string;
  policy_version: string;
  granted_at: string;
  withdrawn_at: string | null;
  // False once the policy version has moved on since this grant. Optional so an
  // older API response still reads as current.
  is_current_policy?: boolean;
};

export const DOCUMENTS_PURPOSE = "documents.processing";

export function listDocuments(): Promise<DocumentRecord[]> {
  return apiFetch<DocumentRecord[]>("/api/v1/vault/documents");
}

export function uploadDocument(file: File): Promise<DocumentRecord> {
  const form = new FormData();
  form.append("file", file);
  return apiUpload<DocumentRecord>("/api/v1/vault/documents", form);
}

export function listDocumentFields(id: string): Promise<ExtractedField[]> {
  return apiFetch<ExtractedField[]>(`/api/v1/vault/documents/${id}/fields`);
}

// Reads a stored document again. The server runs the same extraction on the
// stored bytes, so it can only help when the first attempt failed for a
// passing reason (a crash or a timeout), not when the file cannot be read.
export function retryDocument(id: string): Promise<DocumentRecord> {
  return apiFetch<DocumentRecord>(`/api/v1/vault/documents/${id}/retry`, {
    method: "POST",
  });
}

export function deleteDocument(id: string): Promise<void> {
  return apiFetch<void>(`/api/v1/vault/documents/${id}`, { method: "DELETE" });
}

export function listGrants(): Promise<ConsentRecord[]> {
  return apiFetch<ConsentRecord[]>("/api/v1/consent/grants");
}

export function grantConsent(purpose: string): Promise<ConsentRecord> {
  return apiFetch<ConsentRecord>("/api/v1/consent/grants", {
    method: "POST",
    body: JSON.stringify({ purpose }),
  });
}

export function withdrawConsent(consentId: string): Promise<ConsentRecord> {
  return apiFetch<ConsentRecord>(
    `/api/v1/consent/grants/${consentId}/withdraw`,
    { method: "POST" }
  );
}

export function hasActiveGrant(
  grants: ConsentRecord[],
  purpose: string
): boolean {
  // The API only honours a grant for the current policy version, so a grant
  // made under an older one must read as "not granted" and offer a new grant.
  return grants.some(
    (g) =>
      g.purpose === purpose &&
      g.withdrawn_at === null &&
      g.is_current_policy !== false
  );
}
