"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { LoadingMessage, StatusMessage } from "@/components/StatusMessage";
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
import {
  computeProgress,
  advisorySummary,
  describeDraftFailure,
  fieldIssueMessage,
  fieldSource,
  formatHint,
  issueSummary,
  profileNote,
  profileStateFor,
  refreshSummary,
  sourceLabel,
  type DraftAction,
} from "@/lib/draftReview";
import { completeDraft, type SuggestedLink } from "@/lib/locker";
import { usePageTitle } from "@/lib/page-title";
import { listProfileValues, type ProfileValue } from "@/lib/profile";
import {
  hasActiveGrant,
  listDocuments,
  listGrants,
  type DocumentRecord,
} from "@/lib/vault";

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

/** Focuses a field's input, or its row when the input is locked or missing. */
function focusField(fieldId: string) {
  const input = document.getElementById(`field-${fieldId}`);
  const target =
    input instanceof HTMLInputElement && !input.disabled
      ? input
      : document.getElementById(`row-${fieldId}`);
  target?.focus();
  if (typeof target?.scrollIntoView === "function") {
    target.scrollIntoView({ block: "center" });
  }
}

const BUTTON = "rounded border border-neutral-300 px-3 py-1";

type FocusRequest = { kind: "field"; id: string } | { kind: "feedback" };

export function DraftDetail({ draftId }: { draftId: string }) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [drafting, setDrafting] = useState<Record<string, string>>({});
  // Profile-filled fields the citizen has unlocked to type their own value.
  // Nothing changes on the server until they save.
  const [overriding, setOverriding] = useState<Record<string, boolean>>({});
  const [linkPicks, setLinkPicks] = useState<Record<string, string>>({});
  const [suggestedLinks, setSuggestedLinks] = useState<SuggestedLink[]>([]);
  const [exportText, setExportText] = useState<string | null>(null);
  // null means the consent state could not be read; the page then says
  // nothing about pre-fill rather than guessing.
  const [profileAllowed, setProfileAllowed] = useState<boolean | null>(null);
  const [profileValues, setProfileValues] = useState<ProfileValue[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<FocusRequest | null>(null);
  const feedbackRef = useRef<HTMLDivElement>(null);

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
        try {
          // Used only to explain why a field was or was not pre-filled. Any
          // failure leaves the explanation out; it never blocks the draft.
          const allowed = hasActiveGrant(await listGrants(), "profile.storage");
          setProfileAllowed(allowed);
          setProfileValues(allowed ? await listProfileValues() : []);
        } catch {
          setProfileValues([]);
        }
      } catch {
        setError("Could not load the draft.");
      }
    }
    void load();
  }, [draftId]);

  useEffect(() => {
    if (!focusRequest) {
      return;
    }
    if (focusRequest.kind === "feedback") {
      feedbackRef.current?.focus();
    } else {
      focusField(focusRequest.id);
    }
  }, [focusRequest]);

  // Typed text lives only in this page until it is saved. Leaving the tab or
  // reloading would drop it, so the browser is asked to confirm first.
  const unsavedCount = draft === null ? 0 : dirtyFieldIds(draft).length;
  useEffect(() => {
    if (unsavedCount === 0) {
      return;
    }
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsavedCount]);

  function jumpTo(issueTarget: { field?: string; group?: string }) {
    if (issueTarget.field) {
      focusField(issueTarget.field);
      return;
    }
    const element = issueTarget.group
      ? document.getElementById(`group-${issueTarget.group}`)
      : document.getElementById("declaration");
    element?.focus();
    if (typeof element?.scrollIntoView === "function") {
      element.scrollIntoView({ block: "center" });
    }
  }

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
        // A profile-filled field is locked unless the citizen chose to use
        // their own value instead.
        const editable =
          current.values[field.id]?.origin !== "profile" ||
          overriding[field.id] === true;
        return (
          typed !== undefined &&
          editable &&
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
        latest = await updateField(
          latest.id,
          fieldId,
          drafting[fieldId],
          overriding[fieldId] === true,
        );
        savedIds.push(fieldId);
      } catch {
        const label =
          current.template_snapshot.fields.find((field) => field.id === fieldId)
            ?.label ?? "a field";
        if (savedIds.length > 0) {
          applyDraft(latest);
          clearDrafting(savedIds);
        }
        setError(
          `Could not save your change to ${label}. Save it, then try again. Anything you typed is still here.`,
        );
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
    setOverriding((existing) => {
      const next = { ...existing };
      for (const fieldId of fieldIds) {
        delete next[fieldId];
      }
      return next;
    });
  }

  /**
   * One request with the shared bookkeeping: busy state, cleared messages and a
   * specific failure message. Returns whether the work finished.
   */
  async function run(
    action: DraftAction,
    label: string,
    work: () => Promise<void>,
  ): Promise<boolean> {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await work();
      return true;
    } catch (failure) {
      setError(describeDraftFailure(failure, action, label));
      return false;
    } finally {
      setBusy(false);
    }
  }

  function labelOf(fieldId: string): string {
    return (
      draft?.template_snapshot.fields.find((field) => field.id === fieldId)
        ?.label ?? "the field"
    );
  }

  /**
   * Saves one field. `keepOwn` marks the value as the citizen's deliberate
   * choice over a confirmed profile value; it is sent only for an unlocked
   * profile field or from "Keep my value", never for an ordinary save.
   */
  async function handleSave(fieldId: string, keepOwn = false) {
    if (draft === null) {
      return;
    }
    const label = labelOf(fieldId);
    const override = keepOwn || overriding[fieldId] === true;
    const value = drafting[fieldId] ?? draft.values[fieldId]?.value ?? "";
    if (override) {
      const field = draft.template_snapshot.fields.find(
        (candidate) => candidate.id === fieldId,
      );
      const profile =
        field?.binding != null
          ? profileStateFor(field.binding, profileValues)
          : null;
      if (
        profile?.kind === "confirmed" &&
        value.trim() === profile.value.trim()
      ) {
        setNotice(null);
        setError(
          `That is the same as your profile value for ${label}. Type a different value, or choose Cancel to keep using your profile.`,
        );
        return;
      }
    }
    await run("save", label, async () => {
      const updated = await updateField(draft.id, fieldId, value, override);
      applyDraft(updated);
      clearDrafting([fieldId]);
      const stillOpen = updated.validation.some(
        (issue) => issue.field_id === fieldId,
      );
      if (value.trim() === "") {
        setNotice(`${label} cleared.`);
      } else if (stillOpen) {
        setNotice(
          `${label} saved, but it still needs fixing. See the message under the field.`,
        );
      } else if (override) {
        setNotice(`${label} saved with your own value instead of your profile's.`);
      } else {
        setNotice(`${label} saved.`);
      }
    });
  }

  function startOverride(fieldId: string, current: string) {
    setError(null);
    setNotice(null);
    setOverriding((existing) => ({ ...existing, [fieldId]: true }));
    setDrafting((existing) => ({ ...existing, [fieldId]: current }));
    setFocusRequest({ kind: "field", id: fieldId });
  }

  function cancelOverride(fieldId: string) {
    clearDrafting([fieldId]);
    setError(null);
  }

  async function handleSaveAll() {
    if (draft === null) {
      return;
    }
    const count = dirtyFieldIds(draft).length;
    await run("save", "your changes", async () => {
      const saved = await saveDirtyFields(draft);
      if (saved !== null) {
        setNotice(`Saved ${count} ${count === 1 ? "change" : "changes"}.`);
      }
    });
  }

  async function handleRefresh() {
    if (draft === null) {
      return;
    }
    await run("refresh", "", async () => {
      const refreshed = await refreshDraft(draft.id);
      applyDraft(refreshed);
      // Only text typed into a field that now comes from the profile is
      // replaced; edits to the other fields are not thrown away.
      // A field the citizen unlocked to type their own value keeps what they
      // are typing; Refresh must not throw that away.
      const nowFromProfile = Object.keys(refreshed.values).filter(
        (fieldId) =>
          refreshed.values[fieldId]?.origin === "profile" &&
          overriding[fieldId] !== true,
      );
      clearDrafting(nowFromProfile);
      setNotice(refreshSummary(draft, refreshed, profileAllowed));
    });
  }

  /**
   * Empties one field through the ordinary field endpoint, so the citizen can
   * type it themselves (or, with `thenRefresh`, take the confirmed profile
   * value instead). Nothing here changes the profile.
   */
  async function handleClearField(fieldId: string, thenRefresh: boolean) {
    if (draft === null) {
      return;
    }
    const label = labelOf(fieldId);
    await run("clear", label, async () => {
      let updated = await updateField(draft.id, fieldId, "");
      if (thenRefresh) {
        updated = await refreshDraft(draft.id);
      }
      applyDraft(updated);
      clearDrafting([fieldId]);
      if (thenRefresh) {
        setNotice(`${label} now uses your confirmed profile value.`);
      } else {
        setNotice(`${label} cleared. Enter it yourself below.`);
        setFocusRequest({ kind: "field", id: fieldId });
      }
    });
  }

  async function handleLink(groupId: string) {
    const documentId = linkPicks[groupId];
    if (draft === null || !documentId) {
      return;
    }
    await run("link", "", async () => {
      applyDraft(await linkDocument(draft.id, documentId, groupId));
      setLinkPicks((current) => ({ ...current, [groupId]: "" }));
    });
  }

  async function handleUnlink(documentId: string, groupId: string) {
    if (draft === null) {
      return;
    }
    await run("unlink", "", async () => {
      applyDraft(await unlinkDocument(draft.id, documentId, groupId));
    });
  }

  async function handleDeclaration(confirmed: boolean) {
    if (draft === null) {
      return;
    }
    await run("declaration", "", async () => {
      applyDraft(await setDeclaration(draft.id, confirmed));
    });
  }

  /**
   * Saves what is typed, then stops with a pointer to the list of fixes when
   * anything is still open, instead of asking the server for a preview or a
   * finish it will refuse.
   */
  async function saveAndCheck(): Promise<Draft | null> {
    if (draft === null) {
      return null;
    }
    const saved = await saveDirtyFields(draft);
    if (saved === null) {
      return null;
    }
    if (saved.validation.length > 0) {
      const count = saved.validation.length;
      setError(
        `${count} ${count === 1 ? "thing needs" : "things need"} fixing before this draft can be previewed or finished. The list at the top of the page shows what to fix.`,
      );
      setFocusRequest({ kind: "feedback" });
      return null;
    }
    return saved;
  }

  async function handleExport() {
    if (draft === null) {
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const saved = await saveAndCheck();
      if (saved === null) {
        return;
      }
      const result = await exportDraft(saved.id);
      setExportText(result.text);
    } catch (exportError) {
      setError(describeDraftFailure(exportError, "preview"));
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
    setNotice(null);
    try {
      const saved = await saveAndCheck();
      if (saved === null) {
        setBusy(false);
        return;
      }
      const completed = await completeDraft(saved.id);
      router.push(`/locker/${completed.id}`);
    } catch (completeError) {
      setError(describeDraftFailure(completeError, "finish"));
      setBusy(false);
    }
  }

  async function handleAcceptSuggestion(suggestion: SuggestedLink) {
    if (draft === null) {
      return;
    }
    const draftId = draft.id;
    await run("link", "", async () => {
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
    });
  }

  async function handleDelete() {
    if (draft === null) {
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await deleteDraft(draft.id);
      router.push("/applications");
    } catch (failure) {
      setError(describeDraftFailure(failure, "delete"));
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

  const snapshot = draft.template_snapshot;
  const globalIssues = draft.validation.filter(
    (issue) => issue.field_id === null && issue.group_id === null,
  );
  const processedDocuments = documents.filter(
    (document) => document.status === "processed",
  );
  const progress = computeProgress(draft);
  const profileFieldCount = snapshot.fields.filter(
    (field) => fieldSource(draft.values[field.id]) === "profile",
  ).length;
  const dirtyIds = dirtyFieldIds(draft);

  function documentNames(groupId: string): string[] {
    return (draft?.document_links[groupId] ?? []).map(
      (documentId) =>
        documents.find((candidate) => candidate.id === documentId)
          ?.original_filename ?? "Unavailable document",
    );
  }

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
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void handleRefresh()}
            disabled={busy}
            className={BUTTON}
          >
            Refresh from profile
          </button>
          <button
            type="button"
            onClick={() => void handleDelete()}
            disabled={busy}
            className={BUTTON}
          >
            Delete draft
          </button>
        </div>
      </header>

      <p
        data-testid="submission-notice"
        className="rounded border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950"
      >
        {snapshot.guidance.not_a_submission_notice}
      </p>

      {/* One place for results, pinned while scrolling, so an error from a
          button at the bottom of the page is not out of sight at the top. */}
      <div
        ref={feedbackRef}
        data-testid="draft-feedback"
        tabIndex={-1}
        className="sticky top-0 z-10 flex flex-col gap-1 bg-white py-1 empty:hidden"
      >
        {error ? <StatusMessage testId="draft-error">{error}</StatusMessage> : null}
        {notice ? (
          <StatusMessage testId="draft-notice" tone="notice">
            {notice}
          </StatusMessage>
        ) : null}
      </div>

      <section
        data-testid="draft-progress"
        aria-labelledby="progress-heading"
        className="flex flex-col gap-2 rounded border border-neutral-200 p-4 text-sm"
      >
        <h2 id="progress-heading" className="font-medium">
          Your progress
        </h2>
        <ul className="flex flex-col gap-1">
          <li>
            Details: {progress.detailsDone} of {progress.detailsTotal} required
            fields complete
          </li>
          <li>
            Evidence: {progress.evidenceDone} of {progress.evidenceTotal}{" "}
            required groups have a document
          </li>
          <li>
            Declaration: {progress.declarationDone ? "confirmed" : "not confirmed yet"}
          </li>
        </ul>
        <p data-testid="draft-saved-note" className="text-neutral-600">
          Everything you save is kept in this draft. You can leave and come
          back.
        </p>
        {dirtyIds.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2">
            <p data-testid="unsaved-note" className="font-medium">
              {dirtyIds.length} {dirtyIds.length === 1 ? "field has" : "fields have"}{" "}
              changes that are not saved yet.
            </p>
            <button
              type="button"
              onClick={() => void handleSaveAll()}
              disabled={busy}
              className={BUTTON}
            >
              Save all changes
            </button>
          </div>
        ) : null}
        {profileAllowed === true ? (
          <p data-testid="prefill-status">
            Profile pre-fill is on:{" "}
            {profileFieldCount === 0
              ? "no field is filled from your profile yet"
              : `${profileFieldCount} ${profileFieldCount === 1 ? "field is" : "fields are"} filled from your profile`}
            . Only values you have confirmed on the{" "}
            <Link href="/profile" className="inline-block py-1 underline">
              Profile page
            </Link>{" "}
            are used.
          </p>
        ) : null}
        {profileAllowed === false ? (
          <p data-testid="prefill-status">
            Profile storage is off, so this draft is not filled from your
            profile and Refresh from profile changes nothing. You can type the
            values yourself, or allow profile storage on the{" "}
            <Link href="/consent" className="inline-block py-1 underline">
              Consent page
            </Link>
            .
          </p>
        ) : null}
      </section>

      {draft.validation.length > 0 ? (
        <section
          data-testid="draft-issues"
          aria-labelledby="issues-heading"
          className="flex flex-col gap-2 rounded border border-red-300 p-4 text-sm"
        >
          <h2 id="issues-heading" className="font-medium">
            To do before you can finish ({draft.validation.length})
          </h2>
          <ul className="flex list-disc flex-col gap-1 pl-5">
            {draft.validation.map((issue, index) => (
              <li key={`${issue.code}-${issue.field_id ?? issue.group_id ?? "draft"}-${issue.document_id ?? ""}-${index}`}>
                <a
                  href={`#${issue.field_id ? `field-${issue.field_id}` : issue.group_id ? `group-${issue.group_id}` : "declaration"}`}
                  onClick={(event) => {
                    event.preventDefault();
                    jumpTo(
                      issue.field_id
                        ? { field: issue.field_id }
                        : issue.group_id
                          ? { group: issue.group_id }
                          : {},
                    );
                  }}
                  className="inline-block py-1 underline"
                >
                  {issueSummary(issue, draft)}
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {draft.advisories.length > 0 ? (
        <section
          data-testid="draft-advisories"
          aria-labelledby="advisories-heading"
          className="flex flex-col gap-2 rounded border border-amber-300 p-4 text-sm"
        >
          <h2 id="advisories-heading" className="font-medium">
            Worth a second look ({draft.advisories.length})
          </h2>
          <p className="text-xs text-neutral-700">
            These do not stop you from finishing. They are reminders from
            official pages, not decisions about your application.
          </p>
          <ul className="flex list-disc flex-col gap-1 pl-5">
            {draft.advisories.map((advisory, index) => (
              <li key={`${advisory.code}-${advisory.field_id ?? "draft"}-${index}`}>
                <a
                  href={`#field-${advisory.field_id ?? ""}`}
                  onClick={(event) => {
                    event.preventDefault();
                    if (advisory.field_id) {
                      jumpTo({ field: advisory.field_id });
                    }
                  }}
                  className="inline-block py-1 underline"
                >
                  {advisorySummary(advisory, draft)}
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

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
            const group = snapshot.checklist_groups.find(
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
                  className={BUTTON}
                >
                  Attach
                </button>
              </div>
            );
          })}
        </section>
      ) : null}

      <section
        className="flex flex-col gap-4"
        aria-labelledby="details-heading"
      >
        <div>
          <h2 id="details-heading" className="font-medium">
            Application details
          </h2>
          <p className="text-xs text-neutral-600">
            Fields marked * are required. Each field says where its value came
            from. Values from your profile are locked here. You can use your own
            value instead, or change them on the Profile page.
          </p>
        </div>
        {snapshot.fields.map((field) => {
          const entry = draft.values[field.id];
          const source = fieldSource(entry);
          const isOverriding = overriding[field.id] === true;
          // Locked while it comes from the profile, unless the citizen chose
          // to use their own value instead.
          const locked = source === "profile" && !isOverriding;
          const value = drafting[field.id] ?? entry?.value ?? "";
          const unsaved = dirtyIds.includes(field.id);
          const fieldIssues = draft.validation.filter(
            (issue) => issue.field_id === field.id,
          );
          const state =
            field.binding !== null && profileAllowed === true
              ? profileStateFor(field.binding, profileValues)
              : null;
          const note = field.binding === null ? null : profileNote(entry, state, profileAllowed);
          const hint = formatHint(field.format);
          const confirmedProfile = state?.kind === "confirmed" ? state : null;
          const divergesFromProfile = fieldIssues.some(
            (issue) => issue.code === "value_diverges_from_profile",
          );
          const conflictsWithProfile = fieldIssues.some(
            (issue) => issue.code === "value_not_source_linked",
          );
          const fieldAdvisories = draft.advisories.filter(
            (advisory) => advisory.field_id === field.id,
          );
          const describedBy = [
            hint ? `hint-${field.id}` : null,
            `source-${field.id}`,
            note ? `note-${field.id}` : null,
            ...fieldIssues.map((_, index) => `issue-${field.id}-${index}`),
            ...fieldAdvisories.map((_, index) => `advisory-${field.id}-${index}`),
          ]
            .filter(Boolean)
            .join(" ");
          return (
            <div
              key={field.id}
              id={`row-${field.id}`}
              tabIndex={-1}
              className="flex flex-col gap-1"
            >
              <label htmlFor={`field-${field.id}`} className="text-sm">
                {field.label}
                {field.required ? " *" : ""}
              </label>
              <form
                onSubmit={(event: FormEvent) => {
                  event.preventDefault();
                  if (!locked) {
                    void handleSave(field.id);
                  }
                }}
                className="flex gap-2"
              >
                <input
                  id={`field-${field.id}`}
                  value={value}
                  disabled={locked || busy}
                  aria-required={field.required ? true : undefined}
                  aria-invalid={fieldIssues.length > 0 ? true : undefined}
                  aria-describedby={describedBy}
                  onChange={(event) =>
                    setDrafting((current) => ({
                      ...current,
                      [field.id]: event.target.value,
                    }))
                  }
                  className="min-w-0 flex-1 rounded border border-neutral-300 px-2 py-1"
                />
                {locked ? null : (
                  <button
                    type="submit"
                    aria-label={`Save ${field.label}`}
                    disabled={busy}
                    className={BUTTON}
                  >
                    Save
                  </button>
                )}
                {isOverriding ? (
                  <button
                    type="button"
                    onClick={() => cancelOverride(field.id)}
                    disabled={busy}
                    aria-label={`Cancel: ${field.label}`}
                    className={BUTTON}
                  >
                    Cancel
                  </button>
                ) : null}
              </form>
              <p id={`source-${field.id}`} className="text-xs text-neutral-600">
                {isOverriding
                  ? "Entering your own value instead of your profile's"
                  : sourceLabel(source)}
                {unsaved ? " · not saved yet" : ""}
              </p>
              {locked && profileAllowed === true ? (
                <button
                  type="button"
                  onClick={() => startOverride(field.id, value)}
                  disabled={busy}
                  aria-label={`Use my own value instead: ${field.label}`}
                  className={`${BUTTON} self-start`}
                >
                  Use my own value instead
                </button>
              ) : null}
              {hint ? (
                <p id={`hint-${field.id}`} className="text-xs text-neutral-600">
                  {hint}
                </p>
              ) : null}
              {note ? (
                <p id={`note-${field.id}`} className="text-xs text-neutral-700">
                  {note}
                </p>
              ) : null}
              {fieldIssues.map((issue, index) => (
                <p
                  key={`${issue.code}-${index}`}
                  id={`issue-${field.id}-${index}`}
                  className="text-sm text-red-700"
                >
                  {fieldIssueMessage(issue, field)}
                </p>
              ))}
              {fieldAdvisories.map((advisory, index) => (
                <p
                  key={`${advisory.code}-${index}`}
                  id={`advisory-${field.id}-${index}`}
                  data-testid="field-advisory"
                  className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-sm text-amber-950"
                >
                  <span className="font-medium">Worth checking: </span>
                  {advisory.message}{" "}
                  <a
                    href={advisory.source_url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-block py-1 underline"
                  >
                    {advisory.source_title} (official page, opens in a new tab)
                  </a>
                </p>
              ))}
              {(conflictsWithProfile || source === "override") &&
              confirmedProfile &&
              !unsaved ? (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <button
                    type="button"
                    onClick={() => void handleClearField(field.id, true)}
                    disabled={busy}
                    aria-label={`Use profile value: ${field.label}`}
                    className={BUTTON}
                  >
                    Use profile value
                  </button>
                  <span className="text-xs text-neutral-600">
                    Replaces what you entered with &quot;{confirmedProfile.value}&quot;.
                  </span>
                </div>
              ) : null}
              {conflictsWithProfile && confirmedProfile ? (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <button
                    type="button"
                    onClick={() => void handleSave(field.id, true)}
                    disabled={busy}
                    aria-label={`Keep my value: ${field.label}`}
                    className={BUTTON}
                  >
                    Keep my value
                  </button>
                  <span className="text-xs text-neutral-600">
                    Uses what you entered and marks it as yours, not your
                    profile&apos;s.
                  </span>
                </div>
              ) : null}
              {divergesFromProfile && profileAllowed === false ? (
                <button
                  type="button"
                  onClick={() => void handleClearField(field.id, false)}
                  disabled={busy}
                  aria-label={`Clear and enter it myself: ${field.label}`}
                  className={`${BUTTON} self-start`}
                >
                  Clear and enter it myself
                </button>
              ) : null}
              {divergesFromProfile && profileAllowed !== false ? (
                <button
                  type="button"
                  onClick={() => void handleRefresh()}
                  disabled={busy}
                  aria-label={`Refresh from profile: ${field.label}`}
                  className={`${BUTTON} self-start`}
                >
                  Refresh from profile
                </button>
              ) : null}
            </div>
          );
        })}
      </section>

      <section className="flex flex-col gap-4" aria-label="Evidence checklist">
        <h2 className="font-medium">Evidence checklist</h2>
        {snapshot.checklist_groups.map((group) => {
          const linkedIds = draft.document_links[group.id] ?? [];
          const groupIssues = draft.validation.filter(
            (issue) => issue.group_id === group.id,
          );
          return (
            <section
              key={group.id}
              id={`group-${group.id}`}
              tabIndex={-1}
              className="flex flex-col gap-2 rounded border border-neutral-200 p-4"
            >
              <h3 className="text-sm font-medium">
                {group.label}{" "}
                <span className="text-xs font-normal text-neutral-600">
                  ({group.requirement === "at_least_one" ? "required" : "optional"}
                  {linkedIds.length > 0 ? `, ${linkedIds.length} attached` : ""})
                </span>
              </h3>
              {linkedIds.length > 0 ? (
                <ul className="flex flex-col gap-1">
                  {linkedIds.map((documentId) => {
                    const document = documents.find(
                      (candidate) => candidate.id === documentId,
                    );
                    const name = document?.original_filename ?? "Unavailable document";
                    return (
                      <li key={documentId} className="flex items-center gap-2">
                        <span className="min-w-0 flex-1 break-words text-sm">
                          {name}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleUnlink(documentId, group.id)}
                          disabled={busy}
                          aria-label={`Remove ${name} from ${group.label}`}
                          className={BUTTON}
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
                  aria-label={`Attach to ${group.label}`}
                  className={BUTTON}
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
          {snapshot.declaration.text}
        </label>
      </div>

      <div data-testid="validation-issues" className="flex flex-col gap-1">
        {globalIssues.map((issue, index) => (
          <p key={`${issue.code}-${index}`} className="text-sm text-red-700">
            {issue.message}
          </p>
        ))}
      </div>

      <section
        data-testid="final-review"
        aria-labelledby="review-heading"
        className="flex flex-col gap-3 rounded border border-neutral-300 p-4"
      >
        <h2 id="review-heading" className="font-medium">
          Review before you finish
        </h2>
        <p className="text-sm">
          Check every value and where it came from. RINAVI does not submit this
          application; you submit it yourself on the official portal.
        </p>
        <dl className="flex flex-col gap-2 text-sm">
          {snapshot.fields.map((field) => {
            const entry = draft.values[field.id];
            const source = fieldSource(entry);
            return (
              <div key={field.id} className="flex flex-col">
                <dt className="text-xs text-neutral-600">{field.label}</dt>
                <dd className="break-words">
                  {source === "empty" ? (
                    <span className="text-neutral-600">
                      {field.required ? "Missing (required)" : "Not filled in (optional)"}
                    </span>
                  ) : (
                    <>
                      {entry?.value}{" "}
                      <span className="text-xs text-neutral-600">
                        ({sourceLabel(source).toLowerCase()})
                      </span>
                    </>
                  )}
                </dd>
              </div>
            );
          })}
          {snapshot.checklist_groups.map((group) => {
            const names = documentNames(group.id);
            return (
              <div key={group.id} className="flex flex-col">
                <dt className="text-xs text-neutral-600">{group.label}</dt>
                <dd className="break-words">
                  {names.length > 0 ? (
                    names.join(", ")
                  ) : (
                    <span className="text-neutral-600">
                      {group.requirement === "at_least_one"
                        ? "No document attached (required)"
                        : "No document attached (optional)"}
                    </span>
                  )}
                </dd>
              </div>
            );
          })}
          <div className="flex flex-col">
            <dt className="text-xs text-neutral-600">Declaration</dt>
            <dd>{draft.declaration_confirmed ? "Confirmed" : "Not confirmed yet"}</dd>
          </div>
        </dl>

        {draft.validation.length === 0 ? (
          <div className="flex flex-col gap-2 rounded border border-green-300 bg-green-50 p-4">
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
          </div>
        ) : (
          <p data-testid="draft-not-ready" className="text-sm">
            Not ready to finish: {draft.validation.length}{" "}
            {draft.validation.length === 1 ? "thing needs" : "things need"}{" "}
            fixing. See the list at the top of the page.
          </p>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="font-medium">Official submission steps</h2>
        <ol className="list-decimal pl-5 text-sm">
          {snapshot.guidance.official_channel_steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      </section>

      <div className="flex flex-col gap-2">
        <button
          type="button"
          onClick={() => void handleExport()}
          disabled={busy}
          className={`${BUTTON} self-start`}
        >
          Preview final draft
        </button>
        <p className="text-xs text-neutral-600">
          The preview is the plain text of this prepared application. Anything
          you typed is saved first.
        </p>
      </div>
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
