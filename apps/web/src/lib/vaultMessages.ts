import { ApiError } from "./api";

/** The API refuses larger bodies with 413; checking here saves the round trip. */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

/**
 * What each processing note means for the citizen and what to do next. The
 * notes are internal codes (`docs/services/error-taxonomy.md` §10.2) and must
 * never reach the page as written.
 */
const NOTE_GUIDANCE: Record<string, string> = {
  content_unavailable:
    "The stored file could not be opened. Delete it and upload it again.",
  ocr_not_configured:
    "Image text recognition is not configured, so RINAVI could not read this image. Upload a text-based PDF or TXT instead.",
  no_text_layer:
    "No readable text was found. A scanned PDF is a picture of text, which RINAVI cannot read. Upload a text-based PDF or a TXT file that is not empty.",
  no_fields_detected:
    'RINAVI read the text but found no supported fields. It looks for lines written as "Label: value", such as Name, Date of birth, Address or Annual income. Check that the document has them, or upload a different file.',
  page_limit_exceeded:
    "This PDF has more than 100 pages. Split it and upload only the pages you need.",
  text_limit_exceeded:
    "This file has more text than RINAVI can read. Split it and upload only the part you need.",
  parse_timeout:
    "Reading this PDF took too long. Try a smaller or text-based PDF.",
};

const GENERIC_GUIDANCE = "Try a text-based PDF or TXT instead.";

/** One sentence saying what went wrong with a document and what to do next. */
export function attentionDetail(note: string | null): string {
  if (note === null) {
    return GENERIC_GUIDANCE;
  }
  if (note.startsWith("extraction_failed:")) {
    return "RINAVI could not read this file. It may be damaged or laid out in an unusual way. Save it again as a text-based PDF or TXT and upload that.";
  }
  return NOTE_GUIDANCE[note] ?? GENERIC_GUIDANCE;
}

/**
 * Whether reading the stored file again could give a different answer. Only
 * the failures that can be passing (a parser crash or a timeout) qualify; a
 * scan, an image, an over-long file or a file with no fields reads the same
 * way every time, so offering a retry there would only waste the citizen's
 * time.
 */
export function canRetryReading(note: string | null): boolean {
  return (
    note !== null &&
    (note.startsWith("extraction_failed:") || note === "parse_timeout")
  );
}

/**
 * A problem with the chosen file that is visible before anything is sent, or
 * null when the file is worth uploading. The server still has the final say:
 * it checks the content, not the name, so the type is not judged here.
 */
export function fileProblem(file: File): string | null {
  if (file.size === 0) {
    return "That file is empty. Choose a file that contains text.";
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return "That file is larger than 10 MB. Choose a smaller PDF or TXT file.";
  }
  return null;
}

export type UploadFailure = {
  message: string;
  // The upload was refused because consent is missing, so the consent gate
  // (not an error line) is the right thing to show.
  consentRequired: boolean;
};

/** Turns a failed upload into one message the citizen can act on. */
export function describeUploadFailure(error: unknown): UploadFailure {
  if (error instanceof ApiError) {
    switch (true) {
      case error.status === 403:
        return { message: "", consentRequired: true };
      case error.status === 401:
        return {
          message:
            "Your session has ended. Sign in again, then choose the file and upload it again.",
          consentRequired: false,
        };
      case error.status === 413:
        return {
          message:
            "That file is larger than 10 MB. Choose a smaller PDF or TXT file.",
          consentRequired: false,
        };
      case error.status === 415:
        return {
          message:
            "RINAVI cannot use this type of file. Upload a text-based PDF or a TXT file.",
          consentRequired: false,
        };
      case error.status === 429:
        return {
          message:
            "Too many uploads in a short time. Wait a minute, then try again.",
          consentRequired: false,
        };
      case error.status >= 500:
        return {
          message:
            "Something went wrong on our side. Try again in a moment. If it keeps failing, try a different file.",
          consentRequired: false,
        };
      default:
        return {
          message: "The upload was not accepted. Try again, or try a different file.",
          consentRequired: false,
        };
    }
  }
  // fetch() rejects for a dropped connection and the client aborts a request
  // that outlasts its time limit. Either can hide a request that did finish
  // (docs/services/error-taxonomy.md §11.5), so tell the citizen to look
  // before uploading a second copy.
  const stopped = error instanceof DOMException && error.name === "AbortError";
  return {
    message: stopped
      ? "The upload took too long and was stopped. Check your connection, then reload this page and look in your list before trying again: the file may already have arrived."
      : "Could not reach RINAVI. Check your connection, then choose the file and try again. If the connection dropped part-way, reload this page and look in your list first: the file may already have arrived.",
    consentRequired: false,
  };
}

const FIELD_LABELS: Record<string, string> = {
  full_name: "Full name",
  father_name: "Father's name",
  date_of_birth: "Date of birth",
  gender: "Gender",
  address: "Address",
  annual_income: "Annual income",
  aadhaar_number: "Aadhaar number",
};

export function fieldLabel(fieldKey: string): string {
  return FIELD_LABELS[fieldKey] ?? fieldKey;
}

/** "line 3" becomes "Read from line 3"; any other locator is shown as given. */
export function describeLocator(locator: string): string {
  const match = /^line (\d+)$/.exec(locator);
  return match ? `Read from line ${match[1]}` : `Read from ${locator}`;
}

export function isLowConfidence(confidence: string): boolean {
  return confidence === "low";
}

export function confidenceLabel(confidence: string): string {
  return isLowConfidence(confidence)
    ? "Low confidence — check it against the document"
    : "High confidence";
}

/** The sentence above the list of values, saying what to look at first. */
export function summarizeFields(confidences: string[]): string {
  const total = confidences.length;
  if (total === 0) {
    return "No values were stored for this document.";
  }
  const low = confidences.filter(isLowConfidence).length;
  const noun = total === 1 ? "value" : "values";
  if (low === 0) {
    return `${total} ${noun} read. None is marked low confidence, but check each one against your document.`;
  }
  const verb = low === 1 ? "is" : "are";
  return `${total} ${noun} read. ${low} ${verb} low confidence — check ${low === 1 ? "that one" : "those"} first.`;
}

/** Why the vault could not be loaded, as one sentence with a next step. */
export function describeLoadFailure(error: unknown): string {
  if (error instanceof ApiError && error.status === 401) {
    return "Your session has ended. Sign in again, then reload this page.";
  }
  return "Could not load your vault. Check your connection, then try again.";
}

/** Why reading a stored document again failed. */
export function describeRetryFailure(error: unknown): UploadFailure {
  if (error instanceof ApiError) {
    if (error.status === 403) {
      return { message: "", consentRequired: true };
    }
    if (error.status === 401) {
      return {
        message: "Your session has ended. Sign in again, then try again.",
        consentRequired: false,
      };
    }
    if (error.status === 404) {
      return {
        message:
          "This document is no longer in your vault. Reload this page to see your current list.",
        consentRequired: false,
      };
    }
    if (error.status === 429) {
      return {
        message:
          "Too many requests in a short time. Wait a minute, then try again.",
        consentRequired: false,
      };
    }
    return {
      message:
        "RINAVI could not read the file again. Try again in a moment, or delete it and upload a different file.",
      consentRequired: false,
    };
  }
  return {
    message: "Could not reach RINAVI. Check your connection, then try again.",
    consentRequired: false,
  };
}
