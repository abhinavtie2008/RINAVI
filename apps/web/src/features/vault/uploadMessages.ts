import { ApiError } from "@/lib/api";
import { EMPTY_FILE_DETAIL } from "@/lib/vault";

// What the citizen reads when an upload does not come back as a success.
//
// The one rule that shapes this file: when the browser never got an answer, or
// got a server error, it cannot know whether the server finished storing the
// file before the reply was lost. So those messages never say "nothing was
// saved". They say RINAVI could not complete or confirm the upload, that the
// file may or may not be there, and to look at the document list before trying
// again so the same file is not added twice. Only an answer that is a refusal
// made before anything is stored (a rejected type, size, empty file, rate
// limit, ended sign-in) is allowed to say the upload was not accepted.
//
// Nothing from the exception or the response body is shown; the internal
// detail stays in the console of whoever is debugging, not on the citizen's
// screen.

export type UploadFailure = {
  message: string;
  // True when the file may have been stored without the browser knowing.
  outcomeUnknown: boolean;
};

const CHECK_THE_LIST =
  "Check your document list before trying again, so the same document is not added twice.";

const MAY_OR_MAY_NOT = "The file may or may not have been saved.";

export const UPLOAD_MESSAGES = {
  tooLarge: "That file is larger than 10 MB.",
  unsupported: "Supported types: PDF, PNG, JPEG, TXT.",
  empty:
    "That file is empty, so there is nothing to read. Choose a document that is not empty: a PDF, PNG, JPEG or TXT file.",
  signedOut:
    "RINAVI did not accept the upload because your sign-in has ended. Sign in again, then upload the file.",
  tooMany:
    "RINAVI did not accept the upload because there were too many in a short time. Wait a while, then try again.",
  refused: "RINAVI did not accept this upload. Check the file, then try again.",
  noConnection: `RINAVI could not reach the server, so it could not complete or confirm this upload. ${MAY_OR_MAY_NOT} ${CHECK_THE_LIST}`,
  noReply: `RINAVI did not get a reply in time, so it could not complete or confirm this upload. ${MAY_OR_MAY_NOT} ${CHECK_THE_LIST}`,
  serverProblem: `RINAVI ran into a problem and could not complete or confirm this upload. ${MAY_OR_MAY_NOT} ${CHECK_THE_LIST}`,
} as const;

function isTimeout(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    ((error as { name: unknown }).name === "AbortError" ||
      (error as { name: unknown }).name === "TimeoutError")
  );
}

// A 403 is not handled here: it means consent is no longer active, and the page
// answers that by showing the consent gate again.
export function describeUploadFailure(error: unknown): UploadFailure {
  if (error instanceof ApiError) {
    const { status } = error;
    if (status === 413) return { message: UPLOAD_MESSAGES.tooLarge, outcomeUnknown: false };
    if (status === 415) return { message: UPLOAD_MESSAGES.unsupported, outcomeUnknown: false };
    if (status === 422 && error.message === EMPTY_FILE_DETAIL) {
      return { message: UPLOAD_MESSAGES.empty, outcomeUnknown: false };
    }
    if (status === 401) return { message: UPLOAD_MESSAGES.signedOut, outcomeUnknown: false };
    if (status === 429) return { message: UPLOAD_MESSAGES.tooMany, outcomeUnknown: false };
    if (status >= 500) return { message: UPLOAD_MESSAGES.serverProblem, outcomeUnknown: true };
    return { message: UPLOAD_MESSAGES.refused, outcomeUnknown: false };
  }
  if (isTimeout(error)) return { message: UPLOAD_MESSAGES.noReply, outcomeUnknown: true };
  return { message: UPLOAD_MESSAGES.noConnection, outcomeUnknown: true };
}
