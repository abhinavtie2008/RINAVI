"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { LoadingMessage, StatusMessage } from "@/components/StatusMessage";
import { ApiError } from "@/lib/api";
import {
  deleteDraft,
  exportDraft,
  getDraft,
  linkDocument,
  refreshDraft,
  setDeclaration,
  unlinkDocument,
  updateField,
  type Draft,
} from "@/lib/applications";
import { completeDraft, type SuggestedLink } from "@/lib/locker";
import { usePageTitle } from "@/lib/page-title";
import { listDocuments, type DocumentRecord } from "@/lib/vault";

const SUGGESTED_LINKS_PREFIX = "rinavi:suggested-links:";

function readSuggestedLinks(draftId: string): SuggestedLink[] {
  try {
    const raw = window.sessionStorage.getItem(
      `${SUGGESTED_LINKS_PREFIX}${draftId}`,
    );
    if (raw === null) {
      return [];
    }
    const parsed = JSON.parse(raw) as SuggestedLink[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeSuggestedLinks(draftId: string, links: SuggestedLink[]): void {
  const key = `${SUGGESTED_LINKS_PREFIX}${draftId}`;
  try {
    if (links.length === 0) {
      window.sessionStorage.removeItem(key);
      return;
    }
    window.sessionStorage.setItem(key, JSON.stringify(links));
  } catch {
    // Suggestions are a convenience; blocked storage must not break the page.
    // This runs inside a state updater, where a throw would unmount the draft.
  }
}

export function DraftDetail({ draftId }: { draftId: string }) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [drafting, setDrafting] = useState<Record<string, string>>({});
  const [linkPicks, setLinkPicks] = useState<Record<string, string>>({});
  const [suggestedLinks, setSuggestedLinks] = useState<SuggestedLink[]>([]);
  const [exportText, setExportText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  usePageTitle(draft?.service_name);

  useEffect(() => {
    async function load() {
      try {
        const loadedDraft = await getDraft(draftId);
        setDraft(loadedDraft);
        setSuggestedLinks(readSuggestedLinks(loadedDraft.id));
        try {
          setDocuments(await listDocuments());
        } catch {
          // The document list is optional. A draft can exist without document
          // processing consent, and failing to list the vault (for example a
          // 403 because that consent was never granted) must not hide the
          // draft itself.
          setDocuments([]);
        }
      } catch {
        setError("Could not load the draft.");
      }
    }
    void load();
  }, [draftId]);

  function applyDraft(updated: Draft) {
    setDraft(updated);
    setExportText(null);
  }

  /**
   * Fields whose typed text differs from what is saved. The input shows the
   * typed text, so Preview and Finish must act on it or say they could not:
   * otherwise the screen shows one value and the preview or the finished
   * packet silently uses an older one.
   */
  function dirtyFieldIds(current: Draft): string[] {
    return current.template_snapshot.fields
      .filter((field) => {
        const typed = drafting[field.id];
        return (
          typed !== undefined &&
          current.values[field.id]?.origin !== "profile" &&
          typed !== (current.values[field.id]?.value ?? "")
        );
      })
      .map((field) => field.id);
  }

  /** Saves every edited field in order. Returns the saved draft, or null
   * after reporting the first failure (the caller then stops). */
  async function saveDirtyFields(current: Draft): Promise<Draft | null> {
    let latest = current;
    const savedIds: string[] = [];
    for (const fieldId of dirtyFieldIds(current)) {
      try {
        latest = await updateField(latest.id, fieldId, drafting[fieldId]);
        savedIds.push(fieldId);
      } catch {
        const label =
          current.template_snapshot.fields.find((field) => field.id === fieldId)
            ?.label ?? "a field";
        if (savedIds.length > 0) {
          applyDraft(latest);
          clearDrafting(savedIds);
        }
        setError(`Could not save your change to ${label}. Save it, then try again.`);
        return null;
      }
    }
    if (savedIds.length > 0) {
      applyDraft(latest);
      clearDrafting(savedIds);
    }
    return latest;
  }

  function clearDrafting(fieldIds: string[]) {
    setDrafting((existing) => {
      const next = { ...existing };
      for (const fieldId of fieldIds) {
        delete next[fieldId];
      }
      return next;
    });
  }

  async function handleSave(fieldId: string) {
    if (draft === null) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const value = drafting[fieldId] ?? draft.values[fieldId]?.value ?? "";
      applyDraft(await updateField(draft.id, fieldId, value));
      setDrafting((current) => {
        const next = { ...current };
        delete next[fieldId];
        return next;
      });
    } catch {
      setError("Could not save the field.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRefresh() {
    if (draft === null) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const refreshed = await refreshDraft(draft.id);
      applyDraft(refreshed);
      // Only text typed into a field that now comes from the profile is
      // replaced; edits to the other fields are not thrown away.
      setDrafting((existing) => {
        const next = { ...existing };
        for (const fieldId of Object.keys(next)) {
          if (refreshed.values[fieldId]?.origin === "profile") {
            delete next[fieldId];
          }
        }
        return next;
      });
    } catch {
      setError("Could not refresh profile values.");
    } finally {
      setBusy(false);
    }
  }

  async function handleLink(groupId: string) {
    const documentId = linkPicks[groupId];
    if (draft === null || !documentId) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      applyDraft(await linkDocument(draft.id, documentId, groupId));
      setLinkPicks((current) => ({ ...current, [groupId]: "" }));
    } catch (linkError) {
      if (linkError instanceof ApiError && linkError.status === 422) {
        setError("That document cannot be attached to this group.");
      } else {
        setError("Could not attach the document.");
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleUnlink(documentId: string, groupId: string) {
    if (draft === null) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      applyDraft(await unlinkDocument(draft.id, documentId, groupId));
    } catch {
      setError("Could not remove the document.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeclaration(confirmed: boolean) {
    if (draft === null) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      applyDraft(await setDeclaration(draft.id, confirmed));
    } catch {
      setError("Could not update the declaration.");
    } finally {
      setBusy(false);
    }
  }

  async function handleExport() {
    if (draft === null) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const saved = await saveDirtyFields(draft);
      if (saved === null) {
        return;
      }
      const result = await exportDraft(saved.id);
      setExportText(result.text);
    } catch (exportError) {
      if (exportError instanceof ApiError && exportError.status === 409) {
        setError("Resolve the highlighted issues first.");
      } else {
        setError("Could not preview the draft.");
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleComplete() {
    if (draft === null) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const saved = await saveDirtyFields(draft);
      if (saved === null) {
        setBusy(false);
        return;
      }
      const completed = await completeDraft(saved.id);
      router.push(`/locker/${completed.id}`);
    } catch (completeError) {
      if (completeError instanceof ApiError && completeError.status === 409) {
        setError("Resolve the highlighted issues first.");
      } else if (
        completeError instanceof ApiError &&
        completeError.status === 403
      ) {
        setError(
          "Allow case tracking on the Consent page, then finish the draft.",
        );
      } else {
        setError("Could not finish the draft.");
      }
      setBusy(false);
    }
  }

  async function handleAcceptSuggestion(suggestion: SuggestedLink) {
    if (draft === null) {
      return;
    }
    const draftId = draft.id;
    setBusy(true);
    setError(null);
    try {
      applyDraft(
        await linkDocument(draftId, suggestion.document_id, suggestion.group_id),
      );
      setSuggestedLinks((current) => {
        const next = current.filter(
          (item) =>
            !(
              item.document_id === suggestion.document_id &&
              item.group_id === suggestion.group_id
            ),
        );
        writeSuggestedLinks(draftId, next);
        return next;
      });
    } catch {
      setError("Could not attach the suggested document.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (draft === null) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await deleteDraft(draft.id);
      router.push("/applications");
    } catch {
      setError("Could not delete the draft.");
      setBusy(false);
    }
  }

  if (draft === null) {
    return (
      <main id="main" className="flex w-full max-w-2xl flex-col gap-6">
        <h1 id="main-content" tabIndex={-1} className="text-xl font-semibold">Application</h1>
        {error ? (
          <StatusMessage testId="draft-error">{error}</StatusMessage>
        ) : (
          <LoadingMessage testId="draft-loading" />
        )}
      </main>
    );
  }

  const globalIssues = draft.validation.filter(
    (issue) => issue.field_id === null && issue.group_id === null,
  );
  const processedDocuments = documents.filter(
    (document) => document.status === "processed",
  );

  return (
    <main
      id="main"
      aria-busy={busy}
      className="flex w-full max-w-2xl flex-col gap-6"
    >
      <header className="flex flex-col gap-2">
        <div>
          <h1 id="main-content" tabIndex={-1} className="text-xl font-semibold">{draft.service_name}</h1>
          <p className="text-xs text-neutral-500">Pack {draft.pack_version}</p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void handleRefresh()}
            disabled={busy}
            className="rounded border border-neutral-300 px-3 py-1"
          >
            Refresh from profile
          </button>
          <button
            type="button"
            onClick={() => void handleDelete()}
            disabled={busy}
            className="rounded border border-neutral-300 px-3 py-1"
          >
            Delete draft
          </button>
        </div>
      </header>

      <p
        data-testid="submission-notice"
        className="rounded border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950"
      >
        {draft.template_snapshot.guidance.not_a_submission_notice}
      </p>

      {suggestedLinks.length > 0 ? (
        <section
          data-testid="suggested-evidence"
          className="flex flex-col gap-2 rounded border border-neutral-200 p-4"
        >
          <h2 className="text-sm font-medium">
            Suggested evidence from your previous application
          </h2>
          {suggestedLinks.map((suggestion, index) => {
            const document = documents.find(
              (candidate) => candidate.id === suggestion.document_id,
            );
            const group = draft.template_snapshot.checklist_groups.find(
              (candidate) => candidate.id === suggestion.group_id,
            );
            const filename = document?.original_filename ?? suggestion.document_id;
            return (
              <div
                key={`${suggestion.document_id}-${suggestion.group_id}-${index}`}
                className="flex items-center gap-2"
              >
                <span className="flex-1 text-sm">
                  {filename} → {group?.label ?? suggestion.group_id}
                </span>
                <button
                  type="button"
                  aria-label={`Attach ${filename}`}
                  onClick={() => void handleAcceptSuggestion(suggestion)}
                  disabled={busy}
                  className="rounded border border-neutral-300 px-3 py-1"
                >
                  Attach
                </button>
              </div>
            );
          })}
        </section>
      ) : null}

      <section className="flex flex-col gap-4" aria-label="Application fields">
        {draft.template_snapshot.fields.map((field) => {
          const entry = draft.values[field.id];
          const fromProfile = entry?.origin === "profile";
          const value = drafting[field.id] ?? entry?.value ?? "";
          const fieldIssues = draft.validation.filter(
            (issue) => issue.field_id === field.id,
          );
          return (
            <div key={field.id} className="flex flex-col gap-1">
              <label htmlFor={`field-${field.id}`} className="text-sm">
                {field.label}
                {field.required ? " *" : ""}
              </label>
              <div className="flex gap-2">
                <input
                  id={`field-${field.id}`}
                  value={value}
                  disabled={fromProfile || busy}
                  onChange={(event) =>
                    setDrafting((current) => ({
                      ...current,
                      [field.id]: event.target.value,
                    }))
                  }
                  className="min-w-0 flex-1 rounded border border-neutral-300 px-2 py-1"
                />
                {fromProfile ? (
                  <span className="self-center text-xs text-neutral-500">
                    From your profile
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleSave(field.id)}
                    disabled={busy}
                    className="rounded border border-neutral-300 px-3 py-1"
                  >
                    Save
                  </button>
                )}
              </div>
              {fieldIssues.map((issue, index) => (
                <p
                  key={`${issue.code}-${index}`}
                  className="text-sm text-red-700"
                >
                  {issue.message}
                </p>
              ))}
            </div>
          );
        })}
      </section>

      <section className="flex flex-col gap-4" aria-label="Evidence checklist">
        <h2 className="font-medium">Evidence checklist</h2>
        {draft.template_snapshot.checklist_groups.map((group) => {
          const linkedIds = draft.document_links[group.id] ?? [];
          const groupIssues = draft.validation.filter(
            (issue) => issue.group_id === group.id,
          );
          return (
            <section
              key={group.id}
              className="flex flex-col gap-2 rounded border border-neutral-200 p-4"
            >
              <h3 className="text-sm font-medium">{group.label}</h3>
              {linkedIds.length > 0 ? (
                <ul className="flex flex-col gap-1">
                  {linkedIds.map((documentId) => {
                    const document = documents.find(
                      (candidate) => candidate.id === documentId,
                    );
                    return (
                      <li key={documentId} className="flex items-center gap-2">
                        <span className="flex-1 text-sm">
                          {document?.original_filename ?? "Unavailable document"}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleUnlink(documentId, group.id)}
                          disabled={busy}
                          className="rounded border border-neutral-300 px-3 py-1"
                        >
                          Remove
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : null}
              <label htmlFor={`attach-${group.id}`} className="text-sm">
                Attach document to {group.label}
              </label>
              <div className="flex gap-2">
                <select
                  id={`attach-${group.id}`}
                  value={linkPicks[group.id] ?? ""}
                  onChange={(event) =>
                    setLinkPicks((current) => ({
                      ...current,
                      [group.id]: event.target.value,
                    }))
                  }
                  className="min-w-0 flex-1 rounded border border-neutral-300 px-2 py-1 text-sm"
                >
                  <option value="">Choose a document…</option>
                  {processedDocuments.map((document) => (
                    <option key={document.id} value={document.id}>
                      {document.original_filename}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => void handleLink(group.id)}
                  disabled={busy || !linkPicks[group.id]}
                  className="rounded border border-neutral-300 px-3 py-1"
                >
                  Attach
                </button>
              </div>
              {groupIssues.map((issue, index) => (
                <p
                  key={`${issue.code}-${issue.document_id ?? "group"}-${index}`}
                  className="text-sm text-red-700"
                >
                  {issue.message}
                </p>
              ))}
            </section>
          );
        })}
      </section>

      <div className="flex items-start gap-2">
        {/* The default checkbox is about 13px; the Q3 mobile journey needs a
            24x24px tap target (WCAG 2.2 SC 2.5.8). */}
        <input
          id="declaration"
          type="checkbox"
          checked={draft.declaration_confirmed}
          disabled={busy}
          onChange={(event) => void handleDeclaration(event.target.checked)}
          className="h-6 w-6 shrink-0"
        />
        <label htmlFor="declaration" className="text-sm">
          {draft.template_snapshot.declaration.text}
        </label>
      </div>

      <div data-testid="validation-issues" className="flex flex-col gap-1">
        {globalIssues.map((issue, index) => (
          <p key={`${issue.code}-${index}`} className="text-sm text-red-700">
            {issue.message}
          </p>
        ))}
      </div>

      {draft.validation.length === 0 ? (
        <section className="flex flex-col gap-2 rounded border border-green-300 bg-green-50 p-4">
          <p data-testid="draft-ready" className="text-sm">
            This draft is complete. Finish it to move a frozen copy of the
            packet into your locker.
          </p>
          <button
            type="button"
            data-testid="complete-draft"
            onClick={() => void handleComplete()}
            disabled={busy}
            className="self-start rounded border border-green-600 px-3 py-1 text-green-800"
          >
            Finish and start tracking
          </button>
        </section>
      ) : null}

      {error ? (
        <StatusMessage testId="draft-error">{error}</StatusMessage>
      ) : null}

      <section className="flex flex-col gap-2">
        <h2 className="font-medium">Official submission steps</h2>
        <ol className="list-decimal pl-5 text-sm">
          {draft.template_snapshot.guidance.official_channel_steps.map(
            (step) => (
              <li key={step}>{step}</li>
            ),
          )}
        </ol>
      </section>

      <button
        type="button"
        onClick={() => void handleExport()}
        disabled={busy}
        className="self-start rounded border border-neutral-300 px-3 py-1"
      >
        Preview final draft
      </button>
      {exportText !== null ? (
        <pre
          data-testid="export-text"
          className="overflow-x-auto whitespace-pre-wrap rounded border border-neutral-200 p-4 text-sm"
        >
          {exportText}
        </pre>
      ) : null}
    </main>
  );
}
