import { describe, expect, it } from "vitest";

import { ApiError } from "./api";
import type { ProfileValue } from "./profile";
import {
  countValues,
  describeLoadFailure,
  describeProfileFailure,
  earlierValue,
  missingFieldLabels,
  sourceLine,
  staleExplanation,
  statusLine,
  summarizeValues,
  validateCorrection,
} from "./profileMessages";

function value(overrides: Partial<ProfileValue> = {}): ProfileValue {
  return {
    id: "v1",
    field_key: "full_name",
    value: "Asha Devi",
    status: "unconfirmed",
    source_document_id: "d1",
    source_locator: "line 1",
    confidence: "high",
    stale_reason: null,
    correction_history: [],
    updated_at: "2026-11-12T00:00:00",
    ...overrides,
  };
}

describe("summaries", () => {
  it("counts each state and the low-confidence subset", () => {
    expect(
      countValues([
        value(),
        value({ confidence: "low" }),
        value({ status: "confirmed" }),
        value({ status: "stale", confidence: "low" }),
      ]),
    ).toEqual({
      total: 4,
      confirmed: 1,
      needsReview: 2,
      lowConfidence: 1,
      stale: 1,
    });
  });

  it("uses singular and plural correctly", () => {
    expect(summarizeValues([value()])).toBe(
      "1 value in your profile: 1 needs review.",
    );
    expect(summarizeValues([value(), value()])).toBe(
      "2 values in your profile: 2 need review.",
    );
  });

  it("lists fields that are missing, never the restricted Aadhaar number", () => {
    const labels = missingFieldLabels([value({ field_key: "address" })]);
    expect(labels).toEqual([
      "Full name",
      "Father's name",
      "Date of birth",
      "Gender",
      "Annual income",
    ]);
    expect(labels.join(" ")).not.toMatch(/aadhaar/i);
  });
});

describe("status and source wording", () => {
  it("keeps the wording the rest of the product relies on", () => {
    expect(statusLine(value())).toBe("Needs review");
    expect(statusLine(value({ confidence: "low" }))).toBe(
      "Needs review — low confidence, check it against the document",
    );
    expect(statusLine(value({ status: "confirmed" }))).toBe("Confirmed");
    expect(
      statusLine(value({ status: "stale", stale_reason: "source_document_deleted" })),
    ).toBe("Needs re-check — the source document was deleted");
  });

  it("explains stale values without exposing the reason code", () => {
    const text = staleExplanation("source_document_deleted");
    expect(text).toMatch(/was deleted/);
    expect(text).toMatch(/Drafts do not use it/);
    expect(text).not.toMatch(/source_document_deleted/);
    expect(staleExplanation(null)).toMatch(/has changed/);
  });

  it("names the document, or says why it cannot", () => {
    expect(sourceLine(value(), "income.txt", false)).toBe(
      "Read from income.txt, line 1",
    );
    expect(sourceLine(value(), null, false)).toBe("Read from a document, line 1");
    expect(sourceLine(value(), null, true)).toMatch(/name is hidden/);
    expect(
      sourceLine(value({ status: "confirmed", source_document_id: null }), null, false),
    ).toMatch(/no longer tied to a document/);
    expect(sourceLine(value({ status: "stale", source_document_id: null }), null, false)).toBeNull();
  });

  it("returns the most recent earlier value", () => {
    expect(earlierValue(value())).toBeNull();
    expect(
      earlierValue(
        value({
          correction_history: [
            { old_value: "first", corrected_at: "a" },
            { old_value: "second", corrected_at: "b" },
          ],
        }),
      ),
    ).toBe("second");
  });
});

describe("validateCorrection", () => {
  it("accepts text up to the 500-character API limit", () => {
    expect(validateCorrection("Asha")).toBeNull();
    expect(validateCorrection("a".repeat(500))).toBeNull();
  });

  it("explains blank and over-long text", () => {
    expect(validateCorrection("  ")).toMatch(/Enter a value/);
    expect(validateCorrection("a".repeat(501))).toMatch(/500 characters or fewer.*501/);
  });
});

describe("failure messages", () => {
  it("separates document processing consent from profile storage consent", () => {
    const documents = describeProfileFailure(
      new ApiError(403, "Active consent required for documents.processing"),
      "promote",
    );
    expect(documents.profileConsentLost).toBe(false);
    expect(documents.message).toMatch(/^Could not add values from that document\./);
    expect(documents.message).toMatch(/Consent page/);

    const storage = describeProfileFailure(
      new ApiError(403, "Active consent required for profile.storage"),
      "confirm",
      "Full name",
    );
    expect(storage.profileConsentLost).toBe(true);
    expect(storage.message).toMatch(/Could not confirm Full name\./);
  });

  it("asks for a refresh when the value changed or vanished", () => {
    expect(describeProfileFailure(new ApiError(409, "x"), "confirm").refresh).toBe(true);
    expect(describeProfileFailure(new ApiError(404, "x"), "reject").refresh).toBe(true);
    // A missing document is not a stale value list.
    expect(describeProfileFailure(new ApiError(404, "x"), "promote").refresh).toBe(false);
  });

  it("covers sessions, rate limits, server errors and the network", () => {
    expect(describeProfileFailure(new ApiError(401, "x"), "remove").message).toMatch(/Sign in again/);
    expect(describeProfileFailure(new ApiError(429, "x"), "remove").message).toMatch(/Too many requests/);
    expect(describeProfileFailure(new ApiError(503, "x"), "remove").message).toMatch(/our side/);
    expect(describeProfileFailure(new TypeError("Failed to fetch"), "remove").message).toMatch(/Could not reach RINAVI/);
  });

  it("separates a signed-out load from a network one", () => {
    expect(describeLoadFailure(new ApiError(401, "x"))).toMatch(/Sign in again/);
    expect(describeLoadFailure(new Error("x"))).toMatch(/Check your connection/);
  });
});
