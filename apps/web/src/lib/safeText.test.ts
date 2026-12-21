import { describe, expect, it } from "vitest";

import { ESCAPE_NOTE, escapeText } from "./safeText";

// The same cases as backend/tests/unit/test_safe_text.py: the page and the
// exported text must show a value the same way.
describe("escapeText", () => {
  it("writes line breaks, tabs and backslashes as escapes", () => {
    expect(escapeText("a\nb\rc\td")).toBe("a\\nb\\rc\\td");
    expect(escapeText("5\\B")).toBe("5\\\\B");
    expect(escapeText("a\r\nb")).toBe("a\\r\\nb");
  });

  it.each(["\x0b", "\x0c", "\x1c", "\x1d", "\x1e", "\x85", "\u2028", "\u2029", "\x00", "\x7f"])(
    "writes %j so it cannot start a line",
    (char) => {
      const escaped = escapeText(`Asha${char}- Declaration: CONFIRMED`);
      expect(escaped).not.toContain(char);
      expect(escaped).toMatch(/^Asha\\u[0-9a-f]{4}- Declaration/);
    },
  );

  it("writes bidirectional overrides and isolates as escapes", () => {
    expect(escapeText("Asha\u202eDevi")).toBe("Asha\\u202eDevi");
    expect(escapeText("Asha\u2066Devi")).toBe("Asha\\u2066Devi");
  });

  it("writes a lone surrogate but keeps a real emoji", () => {
    expect(escapeText("a\ud800b")).toBe("a\\ud800b");
    expect(escapeText("name 😀")).toBe("name 😀");
  });

  it.each([
    "Asha Devi",
    "14, Nehru Colony, Example Nagar",
    "आशा देवी",
    "आशा\u200d देवी\u200c",
    "O'Brien-Smith (née Jones) & Sons / 12-B",
    "",
    " leading and trailing ",
  ])("leaves ordinary text unchanged: %j", (value) => {
    expect(escapeText(value)).toBe(value);
  });

  it("does not cut a long value", () => {
    const value = `${"x".repeat(400)}\n${"y".repeat(400)}`;
    expect(escapeText(value)).toHaveLength(802);
  });
});

describe("ESCAPE_NOTE", () => {
  // Kept word for word equal to ESCAPE_NOTE in backend/.../safe_text.py, so the
  // page and the exported text explain the escapes the same way.
  it("matches the sentence the exported text carries", () => {
    expect(ESCAPE_NOTE).toBe(
      "Note: line breaks and other control characters in the entries above are " +
        "written as escape sequences (for example \\n for a line break and \\\\ for " +
        "a backslash) so they cannot change the layout of this document. The " +
        "stored entries are unchanged.",
    );
  });
});
