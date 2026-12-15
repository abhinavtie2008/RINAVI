"use client";

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type RefObject,
} from "react";

import { LoadingMessage, StatusMessage } from "@/components/StatusMessage";
import {
  PROFILE_PURPOSE,
  confirmValue,
  correctValue,
  deleteAllProfileValues,
  deleteProfileValue,
  formatProfileValue,
  listProfileValues,
  promoteDocument,
  rejectValue,
  type ProfileValue,
} from "@/lib/profile";
import {
  CONSENT_OFF_NOTE,
  PRE_FILL_NOTE,
  REVIEW_GUIDE,
  describeLoadFailure,
  describeProfileFailure,
  earlierValue,
  fieldLabel,
  missingFieldLabels,
  sourceLine,
  staleExplanation,
  statusLine,
  summarizeValues,
  validateCorrection,
  type ProfileAction,
} from "@/lib/profileMessages";
import {
  grantConsent,
  hasActiveGrant,
  listDocuments,
  listGrants,
  type DocumentRecord,
} from "@/lib/vault";

type FocusRequest =
  | { kind: "summary" }
  | { kind: "input" }
  | { kind: "row"; id: string };

const BUTTON = "rounded border border-neutral-300 px-3 py-1";

const STATUS_BORDER: Record<ProfileValue["status"], string> = {
  confirmed: "border-l-green-700",
  unconfirmed: "border-l-amber-600",
  stale: "border-l-red-700",
};

export function ProfilePage() {
  const [ready, setReady] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [consentGranted, setConsentGranted] = useState(false);
  const [values, setValues] = useState<ProfileValue[]>([]);
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [documentsUnavailable, setDocumentsUnavailable] = useState(false);
  const [correctingId, setCorrectingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [draftError, setDraftError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [valuesDeleted, setValuesDeleted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<FocusRequest | null>(null);

  const summaryRef = useRef<HTMLParagraphElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const rowButtons = useRef(new Map<string, HTMLButtonElement>());

  useEffect(() => {
    if (!focusRequest) {
      return;
    }
    if (focusRequest.kind === "summary") {
      summaryRef.current?.focus();
    } else if (focusRequest.kind === "input") {
      inputRef.current?.focus();
    } else {
      rowButtons.current.get(focusRequest.id)?.focus();
    }
  }, [focusRequest]);

  const loadValuesAndDocuments = useCallback(async () => {
    const [loadedValues, loadedDocuments] = await Promise.all([
      listProfileValues(),
      // Documents are used to name sources and to offer "Use this document",
      // not to show stored values. Without document-processing consent this
      // request is a 403; that must not hide the profile, but the page says
      // what it cannot show instead of silently dropping it.
      listDocuments().catch(() => null),
    ]);
    setValues(loadedValues);
    setDocuments(loadedDocuments ?? []);
    setDocumentsUnavailable(loadedDocuments === null);
  }, []);

  useEffect(() => {
    async function load() {
      try {
        const grants = await listGrants();
        const granted = hasActiveGrant(grants, PROFILE_PURPOSE);
        setConsentGranted(granted);
        if (granted) {
          await loadValuesAndDocuments();
        }
      } catch (failure) {
        setLoadError(describeLoadFailure(failure));
      } finally {
        setReady(true);
      }
    }
    void load();
  }, [attempt, loadValuesAndDocuments]);

  function retryLoad() {
    setLoadError(null);
    setReady(false);
    setAttempt((count) => count + 1);
  }

  /**
   * Runs one request with the shared bookkeeping: busy state, cleared
   * messages, and a specific failure message. A 403 for profile storage sends
   * the citizen back to the consent gate; a 404 or 409 reloads the list so the
   * page stops showing a value that has changed or gone.
   */
  async function runAction(
    action: ProfileAction,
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
      const described = describeProfileFailure(failure, action, label);
      setError(described.message);
      if (described.profileConsentLost) {
        setConsentGranted(false);
        setCorrectingId(null);
      }
      if (described.refresh) {
        setCorrectingId(null);
        try {
          setValues(await listProfileValues());
        } catch {
          // The message above already says the list may be out of date.
        }
      }
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleGrant() {
    const granted = await runAction("grant", "", async () => {
      await grantConsent(PROFILE_PURPOSE);
    });
    if (!granted) {
      return;
    }
    setConsentGranted(true);
    try {
      await loadValuesAndDocuments();
    } catch (failure) {
      setLoadError(describeLoadFailure(failure));
    }
  }

  async function handleDeleteSavedValues() {
    await runAction("deleteAll", "", async () => {
      await deleteAllProfileValues();
      setValues([]);
      setValuesDeleted(true);
      setConfirmingDelete(false);
    });
  }

  function documentName(value: ProfileValue): string | null {
    if (!value.source_document_id) {
      return null;
    }
    return (
      documents.find((document) => document.id === value.source_document_id)
        ?.original_filename ?? null
    );
  }

  function replaceValue(updated: ProfileValue) {
    setValues((current) =>
      current.map((value) => (value.id === updated.id ? updated : value)),
    );
  }

  async function handlePromote(document: DocumentRecord) {
    await runAction("promote", "", async () => {
      const next = await promoteDocument(document.id);
      setValues(next);
      const added = next.filter(
        (value) =>
          value.source_document_id === document.id &&
          value.status === "unconfirmed",
      ).length;
      setNotice(
        added === 0
          ? `Nothing new was added from ${document.original_filename}. Values you have already confirmed are never replaced.`
          : `Read ${added} ${added === 1 ? "value" : "values"} from ${document.original_filename}. ${added === 1 ? "It is" : "They are"} marked Needs review until you confirm or correct ${added === 1 ? "it" : "them"}. Values you have already confirmed are never replaced.`,
      );
      setFocusRequest({ kind: "summary" });
    });
  }

  async function handleConfirm(value: ProfileValue) {
    const label = fieldLabel(value.field_key);
    await runAction("confirm", label, async () => {
      replaceValue(await confirmValue(value.id));
      setNotice(
        `${label} confirmed. Your application drafts can now be pre-filled with it.`,
      );
      setFocusRequest({ kind: "row", id: value.id });
    });
  }

  async function handleReject(value: ProfileValue) {
    const label = fieldLabel(value.field_key);
    await runAction("reject", label, async () => {
      await rejectValue(value.id);
      setValues((current) => current.filter((item) => item.id !== value.id));
      setNotice(
        `${label} rejected and removed. It was not used anywhere. Use a document again to read it afresh, or upload a clearer one.`,
      );
      setFocusRequest({ kind: "summary" });
    });
  }

  async function handleRemove(value: ProfileValue) {
    const label = fieldLabel(value.field_key);
    await runAction("remove", label, async () => {
      await deleteProfileValue(value.id);
      setValues((current) => current.filter((item) => item.id !== value.id));
      setNotice(`${label} removed from your profile.`);
      setFocusRequest({ kind: "summary" });
    });
  }

  function startCorrection(value: ProfileValue) {
    setCorrectingId(value.id);
    setDraft(value.value);
    setDraftError(null);
    setFocusRequest({ kind: "input" });
  }

  function cancelCorrection(id: string) {
    setCorrectingId(null);
    setDraftError(null);
    setFocusRequest({ kind: "row", id });
  }

  async function handleCorrect(event: FormEvent, value: ProfileValue) {
    event.preventDefault();
    const problem = validateCorrection(draft);
    if (problem) {
      setDraftError(problem);
      inputRef.current?.focus();
      return;
    }
    setDraftError(null);
    const label = fieldLabel(value.field_key);
    await runAction("correct", label, async () => {
      replaceValue(await correctValue(value.id, draft.trim()));
      setCorrectingId(null);
      setNotice(
        `${label} saved as your confirmed value. Your application drafts can now be pre-filled with it.`,
      );
      setFocusRequest({ kind: "row", id: value.id });
    });
  }

  function handleCorrectionKeyDown(
    event: KeyboardEvent<HTMLFormElement>,
    id: string,
  ) {
    if (event.key === "Escape") {
      event.preventDefault();
      cancelCorrection(id);
    }
  }

  if (!ready) {
    return <LoadingMessage testId="profile-loading" />;
  }

  if (loadError) {
    return (
      <section
        data-testid="profile-load-error"
        className="flex w-full max-w-md flex-col gap-3"
      >
        <StatusMessage testId="profile-error">{loadError}</StatusMessage>
        <button type="button" onClick={retryLoad} className={`${BUTTON} self-start`}>
          Try again
        </button>
      </section>
    );
  }

  if (!consentGranted) {
    return (
      <section
        data-testid="profile-consent-gate"
        aria-busy={busy}
        className="flex w-full max-w-md flex-col gap-3 rounded border border-neutral-200 px-4 py-6"
      >
        <p className="text-sm">
          Your profile is stored only after you allow it. Values stay marked as
          under review until you confirm or correct them.
        </p>
        <p className="text-sm text-neutral-600">{CONSENT_OFF_NOTE}</p>
        <button
          type="button"
          onClick={() => void handleGrant()}
          disabled={busy}
          className={BUTTON}
        >
          Allow profile storage
        </button>
        <div className="flex flex-col gap-2 border-t border-neutral-200 pt-3">
          <p className="text-sm">
            Deleting your profile values is always available, with or without
            this permission.
          </p>
          {confirmingDelete ? (
            <div
              data-testid="delete-values-confirm"
              className="flex flex-col gap-2 rounded border border-neutral-300 p-3"
            >
              <p className="text-sm">
                This deletes every stored profile value, including corrections.
                It cannot be undone.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleDeleteSavedValues()}
                  disabled={busy}
                  className={BUTTON}
                >
                  Confirm delete all
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingDelete(false)}
                  disabled={busy}
                  className={BUTTON}
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmingDelete(true)}
              disabled={busy}
              className={BUTTON}
            >
              Delete all stored profile values
            </button>
          )}
          {valuesDeleted ? (
            <StatusMessage testId="values-deleted" tone="notice">
              Stored profile values deleted.
            </StatusMessage>
          ) : null}
        </div>
        {error ? (
          <StatusMessage testId="profile-error">{error}</StatusMessage>
        ) : null}
      </section>
    );
  }

  const processedDocuments = documents.filter(
    (document) => document.status === "processed",
  );
  const missing = missingFieldLabels(values);

  return (
    <div aria-busy={busy} className="flex w-full max-w-md flex-col gap-6">
      {error ? <StatusMessage testId="profile-error">{error}</StatusMessage> : null}
      {notice ? (
        <StatusMessage testId="profile-notice" tone="notice">
          {notice}
        </StatusMessage>
      ) : null}

      <section
        data-testid="profile-guide"
        aria-labelledby="profile-guide-heading"
        className="flex flex-col gap-1 text-sm"
      >
        <h2 id="profile-guide-heading" className="font-medium">
          How your profile is used
        </h2>
        <p>{PRE_FILL_NOTE}</p>
        {values.length > 0 ? <p>{REVIEW_GUIDE}</p> : null}
      </section>

      {documentsUnavailable ? (
        <p data-testid="documents-unavailable" className="text-sm">
          Your documents could not be listed, most likely because document
          processing is turned off on the Consent page. Source document names
          are hidden and Use this document is unavailable until it is on. Your
          stored values are shown below.
        </p>
      ) : null}

      {processedDocuments.length > 0 ? (
        <section
          data-testid="promote-section"
          aria-labelledby="promote-heading"
          className="flex flex-col gap-2"
        >
          <h2 id="promote-heading" className="text-sm font-medium">
            Add values from a document
          </h2>
          <ul className="flex flex-col gap-1">
            {processedDocuments.map((document) => (
              <li
                key={document.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded border border-neutral-200 px-4 py-2"
              >
                <span className="min-w-0 break-words text-sm">
                  {document.original_filename}
                </span>
                <button
                  type="button"
                  onClick={() => void handlePromote(document)}
                  disabled={busy}
                  aria-label={`Use this document: ${document.original_filename}`}
                  className={BUTTON}
                >
                  Use this document
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {values.length === 0 ? (
        <div className="flex flex-col gap-2">
          <p
            ref={summaryRef}
            tabIndex={-1}
            data-testid="profile-empty"
            className="text-sm text-neutral-600"
          >
            No profile values yet. RINAVI adds a value only by reading a
            document you have uploaded, and only when you choose Use this
            document.
          </p>
          {processedDocuments.length === 0 && !documentsUnavailable ? (
            <p className="text-sm">
              <Link href="/vault" className="underline">
                Upload a document in your vault
              </Link>{" "}
              to get started.
            </p>
          ) : null}
        </div>
      ) : (
        <>
          <p
            ref={summaryRef}
            tabIndex={-1}
            data-testid="profile-summary"
            className="text-sm font-medium"
          >
            {summarizeValues(values)}
          </p>
          <ul className="flex flex-col gap-2">
            {values.map((value) => (
              <ProfileRow
                key={value.id}
                value={value}
                documentName={documentName(value)}
                documentsUnavailable={documentsUnavailable}
                busy={busy}
                correcting={correctingId === value.id}
                draft={draft}
                draftError={draftError}
                inputRef={inputRef}
                registerButton={(element) => {
                  if (element) {
                    rowButtons.current.set(value.id, element);
                  } else {
                    rowButtons.current.delete(value.id);
                  }
                }}
                onDraftChange={(text) => {
                  setDraft(text);
                  setDraftError(null);
                }}
                onConfirm={() => void handleConfirm(value)}
                onReject={() => void handleReject(value)}
                onRemove={() => void handleRemove(value)}
                onStartCorrection={() => startCorrection(value)}
                onCancelCorrection={() => cancelCorrection(value.id)}
                onSubmitCorrection={(event) => void handleCorrect(event, value)}
                onKeyDown={(event) => handleCorrectionKeyDown(event, value.id)}
              />
            ))}
          </ul>
        </>
      )}

      {missing.length > 0 && values.length > 0 ? (
        <p data-testid="profile-missing" className="text-sm">
          Not in your profile yet: {missing.join(", ")}. RINAVI adds these only
          by reading a document you upload.{" "}
          <Link href="/vault" className="underline">
            Go to your vault
          </Link>
          .
        </p>
      ) : null}
    </div>
  );
}

function ProfileRow({
  value,
  documentName,
  documentsUnavailable,
  busy,
  correcting,
  draft,
  draftError,
  inputRef,
  registerButton,
  onDraftChange,
  onConfirm,
  onReject,
  onRemove,
  onStartCorrection,
  onCancelCorrection,
  onSubmitCorrection,
  onKeyDown,
}: {
  value: ProfileValue;
  documentName: string | null;
  documentsUnavailable: boolean;
  busy: boolean;
  correcting: boolean;
  draft: string;
  draftError: string | null;
  inputRef: RefObject<HTMLInputElement | null>;
  registerButton: (element: HTMLButtonElement | null) => void;
  onDraftChange: (text: string) => void;
  onConfirm: () => void;
  onReject: () => void;
  onRemove: () => void;
  onStartCorrection: () => void;
  onCancelCorrection: () => void;
  onSubmitCorrection: (event: FormEvent) => void;
  onKeyDown: (event: KeyboardEvent<HTMLFormElement>) => void;
}) {
  const label = fieldLabel(value.field_key);
  const inputId = `correct-${value.id}`;
  const source = sourceLine(value, documentName, documentsUnavailable);
  const earlier = earlierValue(value);
  const describedBy = draftError
    ? `${inputId}-hint ${inputId}-error`
    : `${inputId}-hint`;

  return (
    <li
      data-testid="profile-value"
      className={`flex flex-col gap-2 rounded border border-l-4 border-neutral-200 px-4 py-3 ${STATUS_BORDER[value.status]}`}
    >
      <p className="text-xs uppercase tracking-wide text-neutral-500">{label}</p>
      <p className="break-words font-medium">
        {formatProfileValue(value.field_key, value.value)}
      </p>
      <p className="text-sm font-medium">{statusLine(value)}</p>
      {source ? <p className="break-words text-xs text-neutral-600">{source}</p> : null}
      {value.status === "unconfirmed" && value.confidence === "high" ? (
        <p className="text-xs text-neutral-600">
          Read with high confidence. Still check it against your document.
        </p>
      ) : null}
      {value.status === "stale" ? (
        <p data-testid="stale-explanation" className="text-sm">
          {staleExplanation(value.stale_reason)}
        </p>
      ) : null}
      {earlier !== null ? (
        <p className="break-words text-xs text-neutral-600">
          Earlier value: {earlier}
        </p>
      ) : null}

      <div className="flex flex-wrap gap-2">
        {value.status === "unconfirmed" ? (
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            aria-label={`Confirm: ${label}`}
            className={BUTTON}
          >
            Confirm
          </button>
        ) : null}
        <button
          type="button"
          ref={registerButton}
          onClick={onStartCorrection}
          disabled={busy}
          aria-expanded={correcting}
          aria-label={
            value.status === "stale"
              ? `Re-check and save: ${label}`
              : `Correct: ${label}`
          }
          className={BUTTON}
        >
          {value.status === "stale" ? "Re-check and save" : "Correct"}
        </button>
        {value.status === "unconfirmed" ? (
          <button
            type="button"
            onClick={onReject}
            disabled={busy}
            aria-label={`Reject: ${label}`}
            className={BUTTON}
          >
            Reject
          </button>
        ) : (
          <button
            type="button"
            onClick={onRemove}
            disabled={busy}
            aria-label={`Remove: ${label}`}
            className={BUTTON}
          >
            Remove
          </button>
        )}
      </div>

      {correcting ? (
        <form
          onSubmit={onSubmitCorrection}
          onKeyDown={onKeyDown}
          noValidate
          className="flex flex-col gap-2"
        >
          <label htmlFor={inputId} className="text-sm font-medium">
            Correct {label}
          </label>
          <input
            id={inputId}
            ref={inputRef}
            value={draft}
            onChange={(event) => onDraftChange(event.target.value)}
            aria-describedby={describedBy}
            aria-invalid={draftError ? true : undefined}
            className="rounded border border-neutral-300 px-3 py-1"
          />
          <p id={`${inputId}-hint`} className="text-xs text-neutral-600">
            Saving makes this your own confirmed value. It is no longer tied to
            a document, and drafts can use it while profile storage is allowed.
            Press Escape to cancel.
          </p>
          {draftError ? (
            <p id={`${inputId}-error`} role="alert" className="text-sm text-red-700">
              {draftError}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={busy} className={BUTTON}>
              Save
            </button>
            <button
              type="button"
              onClick={onCancelCorrection}
              disabled={busy}
              className={BUTTON}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : null}
    </li>
  );
}
