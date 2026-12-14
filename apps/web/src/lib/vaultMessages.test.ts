import { describe, expect, it } from "vitest";

import { ApiError } from "./api";
import {
  MAX_UPLOAD_BYTES,
  attentionDetail,
  canRetryReading,
  confidenceLabel,
  describeLoadFailure,
  describeLocator,
  describeRetryFailure,
  describeUploadFailure,
  fieldLabel,
  fileProblem,
  summarizeFields,
} from "./vaultMessages";

function fileOfSize(size: number): File {
  const file = new File(["x"], "specimen.txt", { type: "text/plain" });
  Object.defineProperty(file, "size", { value: size });
  return file;
}

describe("attentionDetail", () => {
  it("never returns an internal note code", () => {
    const notes = [
      "content_unavailable",
      "ocr_not_configured",
      "no_text_layer",
      "no_fields_detected",
      "page_limit_exceeded",
      "text_limit_exceeded",
      "parse_timeout",
      "extraction_failed: ParserCrashed",
      "something_new",
      null,
    ];
    for (const note of notes) {
      const detail = attentionDetail(note);
      expect(detail.length).toBeGreaterThan(20);
      if (note !== null) {
        expect(detail).not.toContain(note);
      }
    }
  });

  it("points an unknown or missing note at a text-based PDF or TXT", () => {
    expect(attentionDetail(null)).toBe("Try a text-based PDF or TXT instead.");
    expect(attentionDetail("something_new")).toBe(
      "Try a text-based PDF or TXT instead.",
    );
  });

  it("keeps the OCR wording that says images are not read", () => {
    expect(attentionDetail("ocr_not_configured")).toContain(
      "Image text recognition is not configured",
    );
  });
});

describe("fileProblem", () => {
  it("accepts a file up to exactly 10 MB", () => {
    expect(fileProblem(fileOfSize(1))).toBeNull();
    expect(fileProblem(fileOfSize(MAX_UPLOAD_BYTES))).toBeNull();
  });

  it("refuses an empty file and a file over 10 MB", () => {
    expect(fileProblem(fileOfSize(0))).toContain("empty");
    expect(fileProblem(fileOfSize(MAX_UPLOAD_BYTES + 1))).toContain(
      "larger than 10 MB",
    );
  });
});

describe("describeUploadFailure", () => {
  it("treats 403 as missing consent, not as an error line", () => {
    expect(describeUploadFailure(new ApiError(403, "no consent"))).toEqual({
      message: "",
      consentRequired: true,
    });
  });

  it("never repeats the server's detail text", () => {
    const failure = describeUploadFailure(new ApiError(500, "Traceback: boom"));
    expect(failure.consentRequired).toBe(false);
    expect(failure.message).not.toContain("boom");
  });

  it("tells a connection failure from a timeout, and warns about a hidden success in both", () => {
    const dropped = describeUploadFailure(new TypeError("Failed to fetch"));
    const stopped = describeUploadFailure(
      new DOMException("aborted", "AbortError"),
    );
    expect(dropped.message).toContain("Could not reach RINAVI");
    expect(stopped.message).toContain("took too long");
    for (const failure of [dropped, stopped]) {
      expect(failure.message).toContain("may already have arrived");
      expect(failure.consentRequired).toBe(false);
    }
  });
});

describe("extracted value wording", () => {
  it("labels known fields and falls back to the key", () => {
    expect(fieldLabel("annual_income")).toBe("Annual income");
    expect(fieldLabel("aadhaar_number")).toBe("Aadhaar number");
    expect(fieldLabel("new_field")).toBe("new_field");
  });

  it("turns a line locator into a sentence and leaves other locators readable", () => {
    expect(describeLocator("line 3")).toBe("Read from line 3");
    expect(describeLocator("page 2")).toBe("Read from page 2");
  });

  it("flags low confidence in words, not only by style", () => {
    expect(confidenceLabel("high")).toBe("High confidence");
    expect(confidenceLabel("low")).toContain("Low confidence");
    expect(confidenceLabel("low")).toContain("check it against the document");
  });

  it("summarizes how many values need a check", () => {
    expect(summarizeFields([])).toBe("No values were stored for this document.");
    expect(summarizeFields(["high"])).toBe(
      "1 value read. None is marked low confidence, but check each one against your document.",
    );
    expect(summarizeFields(["high", "low"])).toBe(
      "2 values read. 1 is low confidence — check that one first.",
    );
    expect(summarizeFields(["low", "low", "high"])).toBe(
      "3 values read. 2 are low confidence — check those first.",
    );
  });
});

describe("canRetryReading", () => {
  it("offers a retry only for failures that can be passing", () => {
    expect(canRetryReading("extraction_failed: ParserCrashed")).toBe(true);
    expect(canRetryReading("parse_timeout")).toBe(true);
    for (const note of [
      null,
      "ocr_not_configured",
      "no_text_layer",
      "no_fields_detected",
      "page_limit_exceeded",
      "text_limit_exceeded",
      "content_unavailable",
      "something_new",
    ]) {
      expect(canRetryReading(note)).toBe(false);
    }
  });
});

describe("describeLoadFailure", () => {
  it("separates an ended session from a connection problem", () => {
    expect(describeLoadFailure(new ApiError(401, "x"))).toContain("session has ended");
    expect(describeLoadFailure(new ApiError(500, "x"))).toContain("Check your connection");
    expect(describeLoadFailure(new TypeError("Failed to fetch"))).toContain(
      "Check your connection",
    );
  });
});

describe("describeRetryFailure", () => {
  it("treats 403 as missing consent and never repeats server text", () => {
    expect(describeRetryFailure(new ApiError(403, "x"))).toEqual({
      message: "",
      consentRequired: true,
    });
    const failure = describeRetryFailure(new ApiError(500, "Traceback: boom"));
    expect(failure.message).not.toContain("boom");
    expect(failure.consentRequired).toBe(false);
  });

  it("gives each failure its own next step", () => {
    expect(describeRetryFailure(new ApiError(404, "x")).message).toContain("no longer in your vault");
    expect(describeRetryFailure(new ApiError(429, "x")).message).toContain("Wait a minute");
    expect(describeRetryFailure(new TypeError("Failed to fetch")).message).toContain(
      "Could not reach RINAVI",
    );
  });
});
