import { describe, expect, it } from "vitest";

import { ApiError } from "@/lib/api";
import { EMPTY_FILE_DETAIL } from "@/lib/vault";

import { UPLOAD_MESSAGES, describeUploadFailure } from "./uploadMessages";

describe("describeUploadFailure", () => {
  it("keeps the existing answers for a large or unsupported file", () => {
    expect(describeUploadFailure(new ApiError(413, "x"))).toEqual({
      message: "That file is larger than 10 MB.",
      outcomeUnknown: false,
    });
    expect(
      describeUploadFailure(new ApiError(415, "Supported types: PDF, PNG, JPEG, TXT")),
    ).toEqual({
      message: "Supported types: PDF, PNG, JPEG, TXT.",
      outcomeUnknown: false,
    });
  });

  it("tells an empty file apart from an unsupported one", () => {
    const empty = describeUploadFailure(new ApiError(422, EMPTY_FILE_DETAIL));

    expect(empty.message).toBe(UPLOAD_MESSAGES.empty);
    expect(empty.message).toMatch(/empty/);
    expect(empty.message).toMatch(/not empty/);
    expect(empty.message).not.toMatch(/Supported types/);
    expect(empty.outcomeUnknown).toBe(false);
  });

  it("does not call every 422 an empty file", () => {
    const other = describeUploadFailure(new ApiError(422, "field required"));

    expect(other.message).toBe(UPLOAD_MESSAGES.refused);
    expect(other.message).not.toMatch(/empty/);
  });

  it("says a rejected request was not accepted, for sign-in and rate limits", () => {
    expect(describeUploadFailure(new ApiError(401, "x")).message).toBe(
      UPLOAD_MESSAGES.signedOut,
    );
    expect(describeUploadFailure(new ApiError(429, "x")).message).toBe(
      UPLOAD_MESSAGES.tooMany,
    );
    expect(describeUploadFailure(new ApiError(404, "x")).message).toBe(
      UPLOAD_MESSAGES.refused,
    );
  });

  it.each([
    ["a connection failure", new TypeError("Failed to fetch"), UPLOAD_MESSAGES.noConnection],
    ["a timeout", new DOMException("signal timed out", "AbortError"), UPLOAD_MESSAGES.noReply],
    ["a timeout by name", new DOMException("x", "TimeoutError"), UPLOAD_MESSAGES.noReply],
    ["a server error", new ApiError(500, "boom"), UPLOAD_MESSAGES.serverProblem],
    ["a gateway error", new ApiError(502, "API request failed: 502"), UPLOAD_MESSAGES.serverProblem],
    ["an unavailable service", new ApiError(503, "x"), UPLOAD_MESSAGES.serverProblem],
  ])("does not claim a file was not saved after %s", (_label, error, expected) => {
    const failure = describeUploadFailure(error);

    expect(failure.message).toBe(expected);
    expect(failure.outcomeUnknown).toBe(true);
    expect(failure.message).toMatch(/could not complete or confirm this upload/);
    expect(failure.message).toMatch(/may or may not have been saved/);
    expect(failure.message).toMatch(/Check your document list before trying again/);
    expect(failure.message).toMatch(/not added twice/);
    expect(failure.message).not.toMatch(/not saved|wasn't saved|nothing was saved|not stored/i);
  });

  it("never shows exception or response text", () => {
    const secret = "psycopg2.OperationalError: connection to 10.0.0.5 refused";
    for (const error of [new ApiError(500, secret), new TypeError(secret), new Error(secret)]) {
      expect(describeUploadFailure(error).message).not.toContain("10.0.0.5");
      expect(describeUploadFailure(error).message).not.toMatch(/Error|psycopg/);
    }
  });

  it("never mentions a government portal or submitting anything", () => {
    for (const message of Object.values(UPLOAD_MESSAGES)) {
      expect(message).not.toMatch(/portal|submit|official/i);
    }
  });
});
