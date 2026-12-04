import { afterEach, describe, expect, it } from "vitest";

import { localIsoDate } from "./dates";

const originalTz = process.env.TZ;

afterEach(() => {
  if (originalTz === undefined) delete process.env.TZ;
  else process.env.TZ = originalTz;
});

describe("localIsoDate", () => {
  it("shows the citizen's local date, not the UTC date", () => {
    process.env.TZ = "Asia/Kolkata";
    // 20:30 UTC is 02:00 the next morning in India.
    expect(localIsoDate("2026-11-12T20:30:00Z")).toBe("2026-11-13");
    expect(localIsoDate("2026-11-12T10:00:00Z")).toBe("2026-11-12");
  });

  it("uses the same rule west of UTC", () => {
    process.env.TZ = "America/Los_Angeles";
    // 03:00 UTC is still the evening before in Los Angeles.
    expect(localIsoDate("2026-11-12T03:00:00Z")).toBe("2026-11-11");
  });

  it("leaves a bare date alone", () => {
    process.env.TZ = "America/Los_Angeles";
    expect(localIsoDate("2026-11-12")).toBe("2026-11-12");
  });

  it("falls back to the first ten characters for an unparseable value", () => {
    expect(localIsoDate("not a date at all")).toBe("not a date");
  });
});
