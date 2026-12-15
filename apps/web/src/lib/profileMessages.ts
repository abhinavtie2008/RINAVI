import { ApiError } from "./api";
import type { ProfileValue } from "./profile";

/** The API refuses a correction longer than this (CorrectRequest.value). */
export const MAX_VALUE_LENGTH = 500;

/**
 * The fields a profile can hold. Document extraction produces these six; the
 * Aadhaar number is never kept, so it is not listed as something missing.
 */
const FIELD_LABELS: Record<string, string> = {
  full_name: "Full name",
  father_name: "Father's name",
  date_of_birth: "Date of birth",
  gender: "Gender",
  address: "Address",
  annual_income: "Annual income",
};

export function fieldLabel(fieldKey: string): string {
  return FIELD_LABELS[fieldKey] ?? fieldKey;
}

/** Labels of the fields that have no stored value, in a stable order. */
export function missingFieldLabels(values: ProfileValue[]): string[] {
  const held = new Set(values.map((value) => value.field_key));
  return Object.keys(FIELD_LABELS)
    .filter((key) => !held.has(key))
    .map((key) => FIELD_LABELS[key]);
}

export const REVIEW_GUIDE =
  "For each value: Confirm it if it matches your document, Correct it if it is close, or Reject it if it is wrong.";

/**
 * What a confirmed value is used for. This mirrors the backend rule for
 * drafts: only confirmed values pre-fill, and only while profile storage is
 * allowed (applications/service.py, `_confirmed_profile_values`).
 */
export const PRE_FILL_NOTE =
  "Only confirmed values pre-fill your application drafts, and only while profile storage is allowed. Values that need review or a re-check are never used. RINAVI does not submit anything.";

export const CONSENT_OFF_NOTE =
  "While profile storage is off, your application drafts are not pre-filled from your profile. Values already stored are kept until you delete them.";

export type ValueCounts = {
  total: number;
  confirmed: number;
  needsReview: number;
  lowConfidence: number;
  stale: number;
};

export function countValues(values: ProfileValue[]): ValueCounts {
  const counts: ValueCounts = {
    total: values.length,
    confirmed: 0,
    needsReview: 0,
    lowConfidence: 0,
    stale: 0,
  };
  for (const value of values) {
    if (value.status === "confirmed") counts.confirmed += 1;
    if (value.status === "stale") counts.stale += 1;
    if (value.status === "unconfirmed") {
      counts.needsReview += 1;
      if (value.confidence === "low") counts.lowConfidence += 1;
    }
  }
  return counts;
}

/** One sentence saying how many values are waiting for the citizen. */
export function summarizeValues(values: ProfileValue[]): string {
  const counts = countValues(values);
  const parts: string[] = [];
  if (counts.needsReview > 0) {
    const verb = counts.needsReview === 1 ? "needs" : "need";
    const low =
      counts.lowConfidence > 0
        ? ` (${counts.lowConfidence} low confidence)`
        : "";
    parts.push(`${counts.needsReview} ${verb} review${low}`);
  }
  if (counts.stale > 0) {
    const verb = counts.stale === 1 ? "needs" : "need";
    parts.push(`${counts.stale} ${verb} a re-check`);
  }
  if (counts.confirmed > 0) {
    parts.push(`${counts.confirmed} confirmed`);
  }
  const noun = counts.total === 1 ? "value" : "values";
  return `${counts.total} ${noun} in your profile: ${parts.join(", ")}.`;
}

/** The status line for one value: what it is and what it needs. */
export function statusLine(value: ProfileValue): string {
  if (value.status === "confirmed") {
    return "Confirmed";
  }
  if (value.status === "stale") {
    return `Needs re-check — ${staleReasonLabel(value.stale_reason)}`;
  }
  return value.confidence === "low"
    ? "Needs review — low confidence, check it against the document"
    : "Needs review";
}

function staleReasonLabel(reason: string | null): string {
  if (reason === "source_document_deleted") {
    return "the source document was deleted";
  }
  return "the source changed";
}

/**
 * Why a stale value cannot be trusted yet and what to do about it. Written for
 * the citizen, never the stored reason code.
 */
export function staleExplanation(reason: string | null): string {
  const cause =
    reason === "source_document_deleted"
      ? "The document this value came from was deleted, so RINAVI can no longer show where it came from."
      : "The document this value came from has changed, so it may no longer be right.";
  return `${cause} Drafts do not use it. Check it, then choose Re-check and save to keep it as your own value, or remove it.`;
}

/**
 * Where a value came from, or null when there is nothing to say. `documentName`
 * is null when the document could not be matched; `namesHidden` is true when
 * the document list could not be loaded at all.
 */
export function sourceLine(
  value: ProfileValue,
  documentName: string | null,
  namesHidden: boolean,
): string | null {
  if (value.status === "stale") {
    return null;
  }
  if (value.source_document_id === null) {
    return value.status === "confirmed"
      ? "You entered or corrected this value, so it is no longer tied to a document."
      : null;
  }
  const place = value.source_locator ? `, ${value.source_locator}` : "";
  if (documentName !== null) {
    return `Read from ${documentName}${place}`;
  }
  return `Read from a document${place}${namesHidden ? " (its name is hidden while documents cannot be listed)" : ""}`;
}

/** The value as it was before the citizen's latest correction, if any. */
export function earlierValue(value: ProfileValue): string | null {
  const history = value.correction_history;
  if (history.length === 0) {
    return null;
  }
  return history[history.length - 1].old_value;
}

/** A problem with the text typed into the correction form, or null. */
export function validateCorrection(draft: string): string | null {
  const trimmed = draft.trim();
  if (trimmed.length === 0) {
    return "Enter a value. To delete this value instead, cancel and use Remove or Reject.";
  }
  if (trimmed.length > MAX_VALUE_LENGTH) {
    return `Use ${MAX_VALUE_LENGTH} characters or fewer. You have entered ${trimmed.length}.`;
  }
  return null;
}

export type ProfileAction =
  | "confirm"
  | "correct"
  | "reject"
  | "remove"
  | "promote"
  | "grant"
  | "deleteAll";

export type ProfileFailure = {
  message: string;
  // Profile storage is no longer allowed: show the consent gate.
  profileConsentLost: boolean;
  // The value changed or vanished: reload the list so the page is true again.
  refresh: boolean;
};

function failurePrefix(action: ProfileAction, label: string): string {
  switch (action) {
    case "confirm":
      return `Could not confirm ${label}.`;
    case "correct":
      return `Could not save the correction to ${label}.`;
    case "reject":
      return `Could not reject ${label}.`;
    case "remove":
      return `Could not remove ${label}.`;
    case "promote":
      return "Could not add values from that document.";
    case "grant":
      return "Could not record consent.";
    case "deleteAll":
      return "Could not delete your profile values.";
  }
}

/** Turns a failed profile request into one message with a next step. */
export function describeProfileFailure(
  error: unknown,
  action: ProfileAction,
  label = "the value",
): ProfileFailure {
  const prefix = failurePrefix(action, label);
  const plain = (reason: string, refresh = false): ProfileFailure => ({
    message: `${prefix} ${reason}`,
    profileConsentLost: false,
    refresh,
  });

  if (!(error instanceof ApiError)) {
    return plain("Could not reach RINAVI. Check your connection and try again.");
  }
  switch (true) {
    case error.status === 403 && error.message.includes("documents.processing"):
      return plain(
        "Document processing is turned off. Turn it on from the Consent page, then try again.",
      );
    case error.status === 403:
      return {
        message: `${prefix} Profile storage is turned off, so nothing was changed. Allow it again to continue.`,
        profileConsentLost: true,
        refresh: false,
      };
    case error.status === 401:
      return plain("Your session has ended. Sign in again, then try again.");
    case error.status === 404 && action === "promote":
      return plain(
        "That document is no longer in your vault. Reload this page to see your current documents.",
      );
    case error.status === 404:
      return plain(
        "It is no longer in your profile. The list has been refreshed.",
        true,
      );
    case error.status === 409 && action === "promote":
      return plain(
        "Your profile changed while it was being read, or the document has nothing RINAVI can read. Try again; if it keeps failing, upload the document again.",
      );
    case error.status === 409:
      return plain(
        "It changed since you opened this page. The list has been refreshed.",
        true,
      );
    case error.status === 429:
      return plain("Too many requests in a short time. Wait a minute, then try again.");
    case error.status >= 500:
      return plain(
        "Something went wrong on our side. Try again in a moment.",
      );
    default:
      return plain("Try again.");
  }
}

/** Why the profile could not be loaded, as one sentence with a next step. */
export function describeLoadFailure(error: unknown): string {
  if (error instanceof ApiError && error.status === 401) {
    return "Your session has ended. Sign in again, then reload this page.";
  }
  return "Could not load your profile. Check your connection, then try again.";
}
