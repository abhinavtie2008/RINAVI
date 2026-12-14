"use client";

import { useEffect, useState } from "react";

import { StatusMessage } from "@/components/StatusMessage";
import { listDocumentFields, type ExtractedField } from "@/lib/vault";
import {
  confidenceLabel,
  describeLocator,
  fieldLabel,
  isLowConfidence,
  summarizeFields,
} from "@/lib/vaultMessages";

type LoadState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "loaded"; fields: ExtractedField[] };

/**
 * The values RINAVI picked out of one processed document, each with where it
 * came from and how sure the extractor was. Nothing here is a decision: the
 * citizen checks the values against the file and confirms them later on the
 * profile page.
 */
export function ExtractedFieldsPanel({
  panelId,
  documentId,
  filename,
}: {
  panelId: string;
  documentId: string;
  filename: string;
}) {
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    listDocumentFields(documentId)
      .then((fields) => {
        if (!cancelled) setState({ status: "loaded", fields });
      })
      .catch(() => {
        if (!cancelled) setState({ status: "error" });
      });
    return () => {
      cancelled = true;
    };
    // `attempt` re-runs the request when the citizen presses "Try again".
  }, [documentId, attempt]);

  function handleRetry() {
    setState({ status: "loading" });
    setAttempt((current) => current + 1);
  }

  return (
    <section
      id={panelId}
      data-testid="extracted-fields"
      aria-label={`Values read from ${filename}`}
      className="flex flex-col gap-2 border-t border-neutral-200 pt-2"
    >
      {state.status === "loading" ? (
        <p
          data-testid="fields-loading"
          role="status"
          className="text-sm text-neutral-600"
        >
          Loading the values RINAVI read…
        </p>
      ) : null}

      {state.status === "error" ? (
        <>
          <StatusMessage testId="fields-error">
            Could not load the values for this document. Check your connection
            and try again.
          </StatusMessage>
          <button
            type="button"
            onClick={handleRetry}
            className="self-start rounded border border-neutral-300 px-3 py-1 text-sm"
          >
            Try again
          </button>
        </>
      ) : null}

      {state.status === "loaded" ? (
        <>
          <p className="text-xs text-neutral-600">
            RINAVI picks these values out of the document text with fixed rules
            and can misread them. Check each one against your document. You
            confirm values on the Profile page; RINAVI does not submit
            anything.
          </p>
          <p data-testid="fields-summary" role="status" className="text-sm">
            {summarizeFields(state.fields.map((field) => field.confidence))}
          </p>
          <ul className="flex flex-col gap-2">
            {state.fields.map((field) => (
              <li
                key={field.id}
                data-testid="extracted-field"
                className="flex flex-col gap-1 rounded border border-neutral-200 px-3 py-2"
              >
                <p className="text-xs uppercase tracking-wide text-neutral-500">
                  {fieldLabel(field.field_key)}
                </p>
                {field.field_key === "aadhaar_number" ? (
                  <p className="text-sm">
                    Not kept — RINAVI does not store this number.
                  </p>
                ) : (
                  <p className="break-words font-medium">{field.value}</p>
                )}
                <p className="text-xs text-neutral-600">
                  {describeLocator(field.locator)}
                  {" · "}
                  <span
                    className={
                      isLowConfidence(field.confidence) ? "font-semibold" : ""
                    }
                  >
                    {confidenceLabel(field.confidence)}
                  </span>
                </p>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}
