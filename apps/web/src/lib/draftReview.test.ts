import { describe, expect, it } from "vitest";

import { ApiError } from "./api";
import type { Draft, ValidationIssue } from "./applications";
import {
  computeProgress,
  describeDraftFailure,
  fieldIssueMessage,
  fieldSource,
  formatHint,
  issueSummary,
  profileNote,
  profileStateFor,
  refreshSummary,
  sourceLabel,
  summarizeDraftForList,
} from "./draftReview";
import type { ProfileValue } from "./profile";
import { draftRecord } from "@/features/applications/draftFixtures";

const issue = (
  code: string,
  overrides: Partial<ValidationIssue> = {},
): ValidationIssue => ({
  code,
  field_id: null,
  group_id: null,
  document_id: null,
  message: "API message.",
  ...overrides,
});

const stored = (overrides: Partial<ProfileValue> = {}): ProfileValue => ({
  id: "p1",
  field_key: "full_name",
  value: "Asha Devi",
  status: "confirmed",
  source_document_id: null,
  source_locator: null,
  confidence: null,
  stale_reason: null,
  correction_history: [],
  updated_at: "2026-11-12T00:00:00",
  ...overrides,
});

describe("sources", () => {
  it("separates profile, manual and empty values", () => {
    expect(fieldSource(undefined)).toBe("empty");
    expect(fieldSource({ value: "  ", origin: "citizen" })).toBe("empty");
    expect(fieldSource({ value: "a", origin: "citizen" })).toBe("manual");
    expect(fieldSource({ value: "a", origin: "profile" })).toBe("profile");
    expect(sourceLabel("manual")).toBe("Entered by you");
    expect(sourceLabel("profile")).toBe("From your profile");
  });
});

describe("hints and messages", () => {
  it("states the date and number rules and nothing for plain text", () => {
    expect(formatHint("date")).toMatch(/YYYY-MM-DD/);
    expect(formatHint("numeric")).toMatch(/no commas/);
    expect(formatHint("text")).toBeNull();
  });

  it("rewrites a format failure into what to type, and keeps other messages", () => {
    const field = { id: "dob", label: "DOB", binding: null, required: true, format: "date" };
    expect(fieldIssueMessage(issue("field_format_invalid"), field)).toMatch(
      /not in the expected form\. Use the form YYYY-MM-DD/,
    );
    expect(fieldIssueMessage(issue("field_required"), field)).toBe("API message.");
  });

  it("writes each issue as a line that reads alone", () => {
    const draft = draftRecord();
    expect(issueSummary(issue("field_required", { field_id: "purpose" }), draft)).toBe(
      "Purpose of certificate is required.",
    );
    expect(
      issueSummary(issue("checklist_requirement_unmet", { group_id: "income_evidence" }), draft),
    ).toBe("Income evidence needs a document.");
    expect(
      issueSummary(issue("document_unavailable", { group_id: "income_evidence" }), draft),
    ).toMatch(/no longer available/);
    expect(issueSummary(issue("declaration_missing"), draft)).toBe(
      "The declaration is not confirmed.",
    );
    expect(
      issueSummary(issue("value_diverges_from_profile", { field_id: "applicant_name" }), draft),
    ).toMatch(/no longer matches your confirmed profile/);
  });
});

describe("computeProgress", () => {
  it("counts required fields and groups from the API's own issues", () => {
    const draft = draftRecord({
      validation: [
        issue("field_required", { field_id: "purpose" }),
        issue("checklist_requirement_unmet", { group_id: "income_evidence" }),
        issue("declaration_missing"),
      ],
    });
    expect(computeProgress(draft)).toEqual({
      detailsDone: 1,
      detailsTotal: 2,
      evidenceDone: 0,
      evidenceTotal: 1,
      declarationDone: false,
      issueCount: 3,
    });
  });

  it("does not count a filled field that still has an issue", () => {
    const draft = draftRecord({
      values: { applicant_name: { value: "x", origin: "citizen" } },
      validation: [issue("value_not_source_linked", { field_id: "applicant_name" })],
    });
    expect(computeProgress(draft).detailsDone).toBe(0);
  });

  it("is complete when nothing is open", () => {
    const draft: Draft = draftRecord({
      values: {
        applicant_name: { value: "Asha", origin: "profile" },
        purpose: { value: "Rent", origin: "citizen" },
      },
    });
    const progress = computeProgress(draft);
    expect(progress.detailsDone).toBe(progress.detailsTotal);
    expect(progress.declarationDone).toBe(true);
  });
});

describe("profile relationship", () => {
  it("reads the state of a binding", () => {
    expect(profileStateFor("full_name", [])).toEqual({ kind: "missing" });
    expect(profileStateFor("full_name", [stored()])).toEqual({
      kind: "confirmed",
      value: "Asha Devi",
    });
    expect(profileStateFor("full_name", [stored({ status: "unconfirmed" })]).kind).toBe(
      "needs_review",
    );
    expect(profileStateFor("full_name", [stored({ status: "stale" })]).kind).toBe(
      "needs_recheck",
    );
  });

  it("explains an empty field by what the profile holds", () => {
    expect(profileNote(undefined, null, false)).toMatch(/Profile storage is off/);
    expect(profileNote(undefined, { kind: "needs_review" }, true)).toMatch(
      /still needs review, so it was not used/,
    );
    expect(profileNote(undefined, { kind: "needs_recheck" }, true)).toMatch(/needs a re-check/);
    expect(profileNote(undefined, { kind: "confirmed", value: "A" }, true)).toMatch(
      /Refresh from profile/,
    );
    expect(profileNote(undefined, { kind: "missing" }, true)).toBeNull();
    expect(profileNote(undefined, null, null)).toBeNull();
  });

  it("compares what the citizen typed with the confirmed value", () => {
    const state = { kind: "confirmed" as const, value: "Asha Devi" };
    expect(profileNote({ value: "Asha D", origin: "citizen" }, state, true)).toMatch(
      /confirmed profile says "Asha Devi"/,
    );
    expect(profileNote({ value: " Asha Devi ", origin: "citizen" }, state, true)).toMatch(
      /matches your confirmed profile value/,
    );
    expect(profileNote({ value: "Asha Devi", origin: "profile" }, state, true)).toBeNull();
  });

  it("says what a refresh did", () => {
    const before = draftRecord({ values: {} });
    const after = draftRecord();
    expect(refreshSummary(before, after, true)).toBe(
      "Refreshed from your profile. 1 field updated.",
    );
    expect(refreshSummary(after, after, true)).toBe(
      "Refreshed from your profile. Nothing changed.",
    );
    expect(refreshSummary(before, after, false)).toMatch(/Profile storage is off/);
  });
});

describe("describeDraftFailure", () => {
  it("names the cause and the next step", () => {
    expect(describeDraftFailure(new TypeError("x"), "save", "Purpose")).toMatch(
      /Could not save Purpose\. Could not reach RINAVI.*still here/,
    );
    expect(describeDraftFailure(new ApiError(401, "x"), "save")).toMatch(/Sign in again/);
    expect(describeDraftFailure(new ApiError(403, "x"), "link")).toMatch(
      /Application preparation is turned off/,
    );
    expect(describeDraftFailure(new ApiError(404, "x"), "save")).toMatch(/no longer exists/);
    expect(describeDraftFailure(new ApiError(409, "x"), "preview")).toMatch(/missing or needs fixing/);
    expect(describeDraftFailure(new ApiError(422, "x"), "link")).toMatch(/cannot be attached/);
    expect(describeDraftFailure(new ApiError(422, "x"), "save", "Field")).toMatch(
      /official portal/,
    );
    expect(describeDraftFailure(new ApiError(429, "x"), "save")).toMatch(/Too many requests/);
    expect(describeDraftFailure(new ApiError(503, "x"), "save")).toMatch(/our side/);
  });

  it("keeps the existing tracking-consent wording for Finish", () => {
    expect(
      describeDraftFailure(
        new ApiError(403, "Active consent required for locker.tracking"),
        "finish",
      ),
    ).toBe("Allow case tracking on the Consent page, then finish the draft.");
  });
});

describe("summarizeDraftForList", () => {
  it("counts parts done across details, evidence and declaration", () => {
    const summary = summarizeDraftForList(
      draftRecord({
        validation: [
          issue("field_required", { field_id: "purpose" }),
          issue("declaration_missing"),
        ],
      }),
    );
    expect(summary).toMatchObject({
      status: "in_progress",
      done: 2,
      total: 4,
      headline: "In progress: 2 of 4 parts done",
      next: "Purpose of certificate is required.",
    });
  });

  it("is ready only when the API reports no issue", () => {
    const summary = summarizeDraftForList(
      draftRecord({ declaration_confirmed: true }),
    );
    expect(summary.status).toBe("ready");
    expect(summary.next).toBeNull();
    expect(summary.done).toBe(summary.total);
  });

  it("is not started when nothing has been entered, attached or confirmed", () => {
    const summary = summarizeDraftForList(
      draftRecord({
        values: {},
        validation: [issue("field_required", { field_id: "purpose" })],
      }),
    );
    expect(summary.status).toBe("not_started");
    expect(summary.headline).toBe("Not started");
  });

  it("counts attached evidence as started", () => {
    const summary = summarizeDraftForList(
      draftRecord({
        values: {},
        document_links: { income_evidence: ["d1"] },
        validation: [issue("field_required", { field_id: "purpose" })],
      }),
    );
    expect(summary.status).toBe("in_progress");
  });
});
