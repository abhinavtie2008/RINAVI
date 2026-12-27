"use client";

import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";

import { LoadingMessage, StatusMessage } from "@/components/StatusMessage";
import { ApiError } from "@/lib/api";
import {
  DOCUMENTS_PURPOSE,
  deleteDocument,
  grantConsent,
  hasActiveGrant,
  listDocuments,
  listGrants,
  uploadDocument,
  type DocumentRecord,
} from "@/lib/vault";

import { describeUploadFailure } from "./uploadMessages";

// What deleting a document really does (backend vault/routes.py delete_document
// and profile/service.py mark_values_stale): the file and its extracted fields
// go; profile values already saved from it are kept, and any the citizen has
// not corrected themselves are marked "Needs re-check". The profile page is
// where they are corrected or removed.
export const DELETE_DOCUMENT_CONFIRMATION = [
  "Delete this document?",
  "The document and the information RINAVI read from it will be deleted.",
  'Profile values already saved from it, if there are any, will stay. Any you have not corrected yourself will be marked "Needs re-check". You can correct or remove them separately on your profile page.',
  "This cannot be undone.",
].join("\n\n");

const STATUS_LABELS: Record<string, string> = {
  quarantined: "Queued",
  processing: "Processing",
  processed: "Ready",
  needs_attention: "Needs attention",
  rejected: "Rejected",
};

const NOTE_LABELS: Record<string, string> = {
  content_unavailable:
    "The stored file could not be opened. Delete it and upload it again.",
  ocr_not_configured:
    "Image text recognition is not configured, so RINAVI could not read this image. Upload a text-based PDF or TXT instead.",
  no_text_layer:
    "No readable text was found. If this is a scan, upload a text-based PDF or TXT instead.",
  no_fields_detected:
    "No supported fields were found. Check that the document contains a name, address, or income line.",
};

function attentionDetail(note: string | null): string {
  if (note === null) {
    return "Try a text-based PDF or TXT instead.";
  }
  if (note.startsWith("extraction_failed:")) {
    return "RINAVI could not read this file. Try a text-based PDF or TXT instead.";
  }
  return NOTE_LABELS[note] ?? "Try a text-based PDF or TXT instead.";
}

export function VaultPage() {
  const [ready, setReady] = useState(false);
  const [consentGranted, setConsentGranted] = useState(false);
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    async function load() {
      try {
        const grants = await listGrants();
        const granted = hasActiveGrant(grants, DOCUMENTS_PURPOSE);
        setConsentGranted(granted);
        if (granted) {
          setDocuments(await listDocuments());
        }
      } catch {
        setError("Could not load your vault. Sign in and try again.");
      } finally {
        setReady(true);
      }
    }
    void load();
  }, []);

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
    setFile(event.target.files?.[0] ?? null);
  }

  async function handleUpload(event: FormEvent) {
    event.preventDefault();
    if (file === null) {
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const document = await uploadDocument(file);
      setDocuments((current) => [document, ...current]);
      setNotice(
        document.status === "processed"
          ? `Uploaded ${document.original_filename}. Ready to use.`
          : `Uploaded ${document.original_filename}. ${STATUS_LABELS[document.status] ?? document.status}: ${attentionDetail(document.note)}`,
      );
    } catch (uploadError) {
      if (uploadError instanceof ApiError && uploadError.status === 403) {
        setConsentGranted(false);
      } else {
        const failure = describeUploadFailure(uploadError);
        setError(failure.message);
        if (failure.outcomeUnknown) {
          // The file may have been stored even though no answer arrived. Show
          // the citizen the list as the server now has it, if it can be
          // reached; if not, the message already tells them to check it.
          try {
            setDocuments(await listDocuments());
          } catch {
            // Still unreachable: keep the list as it was.
          }
        }
      }
    } finally {
      // Reset the picker so the same file can be chosen again after a retry,
      // and drop the staged file with it so the button never re-sends a file
      // the picker no longer shows.
      if (fileInputRef.current !== null) {
        fileInputRef.current.value = "";
      }
      setFile(null);
      setBusy(false);
    }
  }

  async function handleDelete(id: string) {
    if (!window.confirm(DELETE_DOCUMENT_CONFIRMATION)) {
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

  if (!ready) {
    return <LoadingMessage testId="vault-loading" />;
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
        <p
          id="document-guidance"
          data-testid="upload-guidance"
          className="text-xs text-neutral-600"
        >
          Text-based PDF or TXT works best. PNG and JPEG are accepted, but
          RINAVI has no image text recognition, so it cannot read values from
          them yet.
        </p>
        {/* A native file input is about 20px tall; the Q3 mobile journey needs
            a 24x24px tap target (WCAG 2.2 SC 2.5.8). */}
        <input
          id="document-file"
          ref={fileInputRef}
          type="file"
          accept=".pdf,.png,.jpg,.jpeg,.txt"
          aria-describedby="document-guidance"
          onChange={handleFileChange}
          className="min-h-6 text-sm"
        />
        <button
          type="submit"
          disabled={busy || file === null}
          className="rounded border border-neutral-300 px-3 py-1"
        >
          Upload document
        </button>
      </form>

      {documents.length === 0 ? (
        <p data-testid="vault-empty" className="text-sm text-neutral-600">
          No documents yet.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {documents.map((document) => (
            <li
              key={document.id}
              data-testid="document-row"
              className="flex items-center justify-between gap-4 rounded border border-neutral-200 px-4 py-2"
            >
              <div>
                <p className="font-medium">{document.original_filename}</p>
                <p className="text-xs text-neutral-500">
                  {STATUS_LABELS[document.status] ?? document.status}
                  {document.status === "needs_attention"
                    ? ` — ${attentionDetail(document.note)}`
                    : ""}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleDelete(document.id)}
                disabled={busy}
                className="rounded border border-neutral-300 px-3 py-1"
              >
                Delete
              </button>
            </li>
          ))}
        </ul>
      )}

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
