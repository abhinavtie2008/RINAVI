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

// The detail the API sends with a 422 for a zero-byte upload. It is the same
// string as EMPTY_FILE_DETAIL in backend/app/modules/vault/validation.py.
export const EMPTY_FILE_DETAIL = "File is empty";

export function listDocuments(): Promise<DocumentRecord[]> {
  return apiFetch<DocumentRecord[]>("/api/v1/vault/documents");
}

export function uploadDocument(file: File): Promise<DocumentRecord> {
  const form = new FormData();
  form.append("file", file);
  return apiUpload<DocumentRecord>("/api/v1/vault/documents", form);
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
