import { describe, expect, it, vi } from "vitest";

import { formatProfileValue, rejectValue, type ProfileValue } from "./profile";

const STORED_GENDER: ProfileValue = {
  id: "v1",
  field_key: "gender",
  value: "female",
  status: "confirmed",
  source_document_id: "d1",
  source_locator: "line 3",
  confidence: "high",
  stale_reason: null,
  correction_history: [],
  updated_at: "2026-11-12T00:00:00",
};

describe("formatProfileValue", () => {
  it("capitalises the stored gender for display", () => {
    expect(formatProfileValue("gender", "female")).toBe("Female");
    expect(formatProfileValue("gender", "male")).toBe("Male");
    expect(formatProfileValue("gender", "non-binary")).toBe("Non-binary");
  });

  it("leaves prose fields exactly as stored", () => {
    expect(formatProfileValue("full_name", "asha devi")).toBe("asha devi");
    expect(formatProfileValue("address", "12 Janpath, New Delhi")).toBe(
      "12 Janpath, New Delhi",
    );
  });

  it("does not change the stored value", () => {
    expect(formatProfileValue(STORED_GENDER.field_key, STORED_GENDER.value)).toBe(
      "Female",
    );
    expect(STORED_GENDER.value).toBe("female");
  });
});

describe("rejectValue", () => {
  it("posts to the reject route and accepts the empty 204 reply", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      await expect(rejectValue("v9")).resolves.toBeUndefined();
      const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toMatch(/\/api\/v1\/profile\/values\/v9\/reject$/);
      expect(init.method).toBe("POST");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
