"use client";

import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";

import { LoadingMessage, StatusMessage } from "@/components/StatusMessage";
import {
  DOCUMENTS_PURPOSE,
  deleteDocument,
  grantConsent,
  hasActiveGrant,
  listDocuments,
  listGrants,
  retryDocument,
  uploadDocument,
  type DocumentRecord,
} from "@/lib/vault";
import {
  attentionDetail,
  canRetryReading,
  describeLoadFailure,
  describeRetryFailure,
  describeUploadFailure,
  fileProblem,
} from "@/lib/vaultMessages";

import { ExtractedFieldsPanel } from "./ExtractedFieldsPanel";

const STATUS_LABELS: Record<string, string> = {
  quarantined: "Queued",
  processing: "Processing",
  processed: "Ready",
  needs_attention: "Needs attention",
  rejected: "Rejected",
};

// Uploads are read inside the request, so a document is normally Ready or
// Needs attention by the time it is listed. A row still queued or processing
// means the answer has not arrived yet; uploading the same file again would
// only create a second copy.
const IN_PROGRESS_STATUSES = new Set(["quarantined", "processing"]);

function statusLine(document: DocumentRecord): string {
  const label = STATUS_LABELS[document.status] ?? document.status;
  if (document.status === "needs_attention") {
    return `${label} — ${attentionDetail(document.note)}`;
  }
  if (IN_PROGRESS_STATUSES.has(document.status)) {
    return `${label} — still being read. Reload this page in a moment; do not upload it again.`;
  }
  return label;
}

export function VaultPage() {
  const [ready, setReady] = useState(false);
  const [consentGranted, setConsentGranted] = useState(false);
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  // The name of the file being uploaded and read, or null when none is.
  const [uploadingName, setUploadingName] = useState<string | null>(null);
  // The name of the stored document being read again, or null when none is.
  const [retryingName, setRetryingName] = useState<string | null>(null);
  // Why the vault could not be loaded. While set, neither the consent gate nor
  // an empty list is shown: both would read as the real state of the vault.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [fileError, setFileError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [openFields, setOpenFields] = useState<Record<string, boolean>>({});

  useEffect(() => {
    async function load() {
      try {
        const grants = await listGrants();
        const granted = hasActiveGrant(grants, DOCUMENTS_PURPOSE);
        setConsentGranted(granted);
        if (granted) {
          setDocuments(await listDocuments());
        }
      } catch (loadFailure) {
        setLoadError(describeLoadFailure(loadFailure));
      } finally {
        setReady(true);
      }
    }
    void load();
  }, [loadAttempt]);

  function handleLoadRetry() {
    setLoadError(null);
    setReady(false);
    setLoadAttempt((current) => current + 1);
  }

  async function handleGrant() {
    setBusy(true);
    setError(null);
    try {
      await grantConsent(DOCUMENTS_PURPOSE);
      setConsentGranted(true);
      setDocuments(await listDocuments());
    } catch {
      setError("Could not record consent.");
    } finally {
      setBusy(false);
    }
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const chosen = event.target.files?.[0] ?? null;
    setError(null);
    const problem = chosen === null ? null : fileProblem(chosen);
    if (problem !== null) {
      // Refuse it here, before anything is sent, and empty the picker so the
      // button and the picker never disagree about what would be uploaded.
      event.target.value = "";
      setFile(null);
      setFileError(problem);
      return;
    }
    setFileError(null);
    setFile(chosen);
  }

  async function handleUpload(event: FormEvent) {
    event.preventDefault();
    if (file === null) {
      return;
    }
    setBusy(true);
    setUploadingName(file.name);
    setError(null);
    setNotice(null);
    try {
      const document = await uploadDocument(file);
      setDocuments((current) => [document, ...current]);
      setNotice(
        document.status === "processed"
          ? `Uploaded ${document.original_filename}. Ready to use. Open "What RINAVI read" to check the values.`
          : `Uploaded ${document.original_filename}. ${STATUS_LABELS[document.status] ?? document.status}: ${attentionDetail(document.note)}`,
      );
    } catch (uploadError) {
      const failure = describeUploadFailure(uploadError);
      if (failure.consentRequired) {
        setConsentGranted(false);
      } else {
        setError(failure.message);
      }
    } finally {
      // Reset the picker so the same file can be chosen again after a retry,
      // and drop the staged file with it so the button never re-sends a file
      // the picker no longer shows.
      if (fileInputRef.current !== null) {
        fileInputRef.current.value = "";
      }
      setFile(null);
      setUploadingName(null);
      setBusy(false);
    }
  }

  async function handleDelete(id: string) {
    if (!window.confirm("Delete this document? This cannot be undone.")) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await deleteDocument(id);
      setDocuments((current) => current.filter((d) => d.id !== id));
    } catch {
      setError("Could not delete the document.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRetryReading(target: DocumentRecord) {
    setBusy(true);
    setRetryingName(target.original_filename);
    setError(null);
    setNotice(null);
    try {
      const updated = await retryDocument(target.id);
      setDocuments((current) =>
        current.map((d) => (d.id === updated.id ? updated : d)),
      );
      setNotice(
        updated.status === "processed"
          ? `Read ${updated.original_filename}. Ready to use. Open "What RINAVI read" to check the values.`
          : `${updated.original_filename} still needs attention: ${attentionDetail(updated.note)}`,
      );
    } catch (retryError) {
      const failure = describeRetryFailure(retryError);
      if (failure.consentRequired) {
        setConsentGranted(false);
      } else {
        setError(failure.message);
      }
    } finally {
      setRetryingName(null);
      setBusy(false);
    }
  }

  function toggleFields(id: string) {
    setOpenFields((current) => ({ ...current, [id]: !current[id] }));
  }

  if (!ready) {
    return <LoadingMessage testId="vault-loading" />;
  }

  if (loadError !== null) {
    return (
      <section
        data-testid="vault-load-failed"
        className="flex w-full max-w-md flex-col gap-3 rounded border border-neutral-200 px-4 py-6"
      >
        <StatusMessage testId="vault-error">{loadError}</StatusMessage>
        <button
          type="button"
          onClick={handleLoadRetry}
          className="self-start rounded border border-neutral-300 px-3 py-1"
        >
          Try again
        </button>
      </section>
    );
  }

  if (!consentGranted) {
    return (
      <section
        data-testid="consent-gate"
        aria-busy={busy}
        className="flex w-full max-w-md flex-col gap-3 rounded border border-neutral-200 px-4 py-6"
      >
        <p className="text-sm">
          RINAVI processes your documents only after you allow it. Nothing is
          uploaded until then, and you can delete anything at any time.
        </p>
        <button
          type="button"
          onClick={() => void handleGrant()}
          disabled={busy}
          className="rounded border border-neutral-300 px-3 py-1"
        >
          Allow document processing
        </button>
        {error ? (
          <StatusMessage testId="vault-error">{error}</StatusMessage>
        ) : null}
      </section>
    );
  }

  return (
    <div aria-busy={busy} className="flex w-full max-w-md flex-col gap-6">
      <form onSubmit={handleUpload} className="flex flex-col gap-2">
        <label htmlFor="document-file" className="text-sm">
          Document file
        </label>
        <div
          id="document-guidance"
          data-testid="upload-guidance"
          className="flex flex-col gap-1 text-xs text-neutral-600"
        >
          <p>
            Use a text-based PDF (up to 100 pages) or a TXT file, up to 10 MB.
          </p>
          <p>
            PNG and JPEG are accepted, but RINAVI has no image text
            recognition, so it cannot read values from them. A scanned page is
            an image too, so a scanned PDF cannot be read either.
          </p>
          <p>
            RINAVI reads your document to help you prepare information. It
            does not submit anything.
          </p>
        </div>
        {/* A native file input is about 20px tall; the Q3 mobile journey needs
            a 24x24px tap target (WCAG 2.2 SC 2.5.8). */}
        <input
          id="document-file"
          ref={fileInputRef}
          type="file"
          accept=".pdf,.png,.jpg,.jpeg,.txt"
          aria-describedby={
            fileError === null
              ? "document-guidance"
              : "document-guidance file-error"
          }
          aria-invalid={fileError !== null}
          onChange={handleFileChange}
          className="min-h-6 text-sm"
        />
        {fileError ? (
          <StatusMessage testId="file-error" id="file-error">
            {fileError}
          </StatusMessage>
        ) : null}
        <button
          type="submit"
          disabled={busy || file === null}
          className="rounded border border-neutral-300 px-3 py-1"
        >
          Upload document
        </button>
        {uploadingName !== null ? (
          <StatusMessage testId="upload-progress" tone="notice">
            Uploading and reading {uploadingName}. A long PDF can take a
            minute. Keep this page open.
          </StatusMessage>
        ) : null}
      </form>

      {documents.length === 0 ? (
        <p data-testid="vault-empty" className="text-sm text-neutral-600">
          No documents yet.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {documents.map((document) => {
            const fieldsOpen =
              document.status === "processed" && openFields[document.id] === true;
            const panelId = `fields-${document.id}`;
            return (
              <li
                key={document.id}
                data-testid="document-row"
                className="flex flex-col gap-2 rounded border border-neutral-200 px-4 py-2"
              >
                <div>
                  <p className="break-words font-medium">
                    {document.original_filename}
                  </p>
                  <p
                    data-testid="document-status"
                    className="text-xs text-neutral-600"
                  >
                    {statusLine(document)}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {document.status === "processed" ? (
                    <button
                      type="button"
                      onClick={() => toggleFields(document.id)}
                      aria-expanded={fieldsOpen}
                      aria-controls={fieldsOpen ? panelId : undefined}
                      aria-label={`What RINAVI read from ${document.original_filename}`}
                      className="rounded border border-neutral-300 px-3 py-1"
                    >
                      What RINAVI read
                    </button>
                  ) : null}
                  {document.status === "needs_attention" &&
                  canRetryReading(document.note) ? (
                    <button
                      type="button"
                      onClick={() => void handleRetryReading(document)}
                      disabled={busy}
                      aria-label={`Try reading again: ${document.original_filename}`}
                      className="rounded border border-neutral-300 px-3 py-1"
                    >
                      Try reading again
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => void handleDelete(document.id)}
                    disabled={busy}
                    aria-label={`Delete ${document.original_filename}`}
                    className="rounded border border-neutral-300 px-3 py-1"
                  >
                    Delete
                  </button>
                </div>
                {fieldsOpen ? (
                  <ExtractedFieldsPanel
                    panelId={panelId}
                    documentId={document.id}
                    filename={document.original_filename}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {retryingName !== null ? (
        <StatusMessage testId="retry-progress" tone="notice">
          Reading {retryingName} again. This can take a minute.
        </StatusMessage>
      ) : null}

      {notice ? (
        <StatusMessage testId="vault-notice" tone="notice">
          {notice}
        </StatusMessage>
      ) : null}

      {error ? (
        <StatusMessage testId="vault-error">{error}</StatusMessage>
      ) : null}
    </div>
  );
}
