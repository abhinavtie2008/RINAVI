import { describe, expect, it } from "vitest";

import { hasActiveGrant, type ConsentRecord } from "./vault";

function grant(overrides: Partial<ConsentRecord> = {}): ConsentRecord {
  return {
    id: "consent-1",
    purpose: "documents.processing",
    policy_version: "1.0",
    granted_at: "2026-11-01T10:00:00Z",
    withdrawn_at: null,
    ...overrides,
  };
}

describe("hasActiveGrant", () => {
  it("is true for an unwithdrawn grant for the purpose", () => {
    expect(hasActiveGrant([grant()], "documents.processing")).toBe(true);
  });

  it("is false for another purpose or a withdrawn grant", () => {
    expect(hasActiveGrant([grant()], "profile.storage")).toBe(false);
    expect(
      hasActiveGrant(
        [grant({ withdrawn_at: "2026-11-02T10:00:00Z" })],
        "documents.processing"
      )
    ).toBe(false);
  });

  it("is false when the grant was made under an older policy version", () => {
    expect(
      hasActiveGrant(
        [grant({ policy_version: "0.9", is_current_policy: false })],
        "documents.processing"
      )
    ).toBe(false);
  });

  it("is true when a current grant sits beside an outdated one", () => {
    expect(
      hasActiveGrant(
        [
          grant({ id: "old", policy_version: "0.9", is_current_policy: false }),
          grant({ id: "new", is_current_policy: true }),
        ],
        "documents.processing"
      )
    ).toBe(true);
  });
});
