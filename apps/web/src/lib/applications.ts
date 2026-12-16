import { apiFetch } from "./api";

export const APPLICATIONS_PURPOSE = "applications.preparation";

export type DraftValue = {
  value: string;
  origin: "profile" | "citizen";
  // True when the citizen deliberately kept their own value over a confirmed
  // profile value. Absent on older drafts.
  overrides_profile?: boolean;
};
export type ValidationIssue = {
  code: string;
  field_id: string | null;
  group_id: string | null;
  document_id: string | null;
  message: string;
};
// A non-blocking note tied to an official source. It never stops a finish.
export type Advisory = {
  code: string;
  field_id: string | null;
  message: string;
  source_title: string;
  source_url: string;
  checked_on: string;
};
export type Draft = {
  id: string;
  service_slug: string;
  service_name: string;
  pack_version: string;
  template_snapshot: {
    fields: {
      id: string;
      label: string;
      binding: string | null;
      required: boolean;
      format: string;
    }[];
    declaration: { required: boolean; text: string };
    checklist_groups: {
      id: string;
      label: string;
      requirement: string;
      accepted_classifications: string[];
    }[];
    guidance: {
      official_channel_steps: string[];
      not_a_submission_notice: string;
    };
  };
  values: Record<string, DraftValue>;
  document_links: Record<string, string[]>;
  declaration_confirmed: boolean;
  validation: ValidationIssue[];
  advisories: Advisory[];
  created_at: string;
  updated_at: string;
};

export function listDrafts(): Promise<Draft[]> {
  return apiFetch<Draft[]>("/api/v1/applications/drafts");
}

export function createDraft(serviceSlug: string): Promise<Draft> {
  return apiFetch<Draft>("/api/v1/applications/drafts", {
    method: "POST",
    body: JSON.stringify({ service_slug: serviceSlug }),
  });
}

export function getDraft(id: string): Promise<Draft> {
  return apiFetch<Draft>(`/api/v1/applications/drafts/${id}`);
}

export function updateField(
  id: string,
  fieldId: string,
  value: string,
  overrideProfile = false,
): Promise<Draft> {
  // The flag is sent only when the citizen chose it, so an ordinary save keeps
  // the strict source-linked check.
  const body = overrideProfile
    ? { value, override_profile: true }
    : { value };
  return apiFetch<Draft>(
    `/api/v1/applications/drafts/${id}/fields/${fieldId}`,
    { method: "PUT", body: JSON.stringify(body) },
  );
}

export function refreshDraft(id: string): Promise<Draft> {
  return apiFetch<Draft>(`/api/v1/applications/drafts/${id}/refresh`, {
    method: "POST",
  });
}

export function linkDocument(
  id: string,
  documentId: string,
  groupId: string,
): Promise<Draft> {
  return apiFetch<Draft>(
    `/api/v1/applications/drafts/${id}/documents/${documentId}`,
    { method: "PUT", body: JSON.stringify({ group_id: groupId }) },
  );
}

export function unlinkDocument(
  id: string,
  documentId: string,
  groupId: string,
): Promise<Draft> {
  return apiFetch<Draft>(
    `/api/v1/applications/drafts/${id}/documents/${documentId}?group_id=${encodeURIComponent(groupId)}`,
    { method: "DELETE" },
  );
}

export function setDeclaration(id: string, confirmed: boolean): Promise<Draft> {
  return apiFetch<Draft>(`/api/v1/applications/drafts/${id}/declaration`, {
    method: "PUT",
    body: JSON.stringify({ confirmed }),
  });
}

export function exportDraft(id: string): Promise<{ text: string }> {
  return apiFetch<{ text: string }>(`/api/v1/applications/drafts/${id}/export`);
}

export function deleteDraft(id: string): Promise<void> {
  return apiFetch<void>(`/api/v1/applications/drafts/${id}`, {
    method: "DELETE",
  });
}

// Used where drafts cannot be listed (the preparation purpose is withdrawn), so
// there is no id to delete one at a time.
export function deleteAllDrafts(): Promise<void> {
  return apiFetch<void>("/api/v1/applications/drafts", { method: "DELETE" });
}
