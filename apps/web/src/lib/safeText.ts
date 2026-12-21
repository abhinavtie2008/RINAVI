/**
 * How the packet page shows citizen-controlled text: the same escape the
 * backend writes into the exported text (backend/app/modules/applications/
 * safe_text.py), so the page and the text agree and neither can be made to
 * show a line that was never a separate entry. Nothing stored is changed.
 *
 * A backslash is written \\, a line feed, carriage return and tab \n, \r, \t,
 * and every other control character, line or paragraph separator, lone
 * surrogate and bidirectional embedding, override or isolate \uXXXX. All
 * other text, including Devanagari, emoji and zero-width joiners, is kept.
 */
const SIMPLE: Record<string, string> = {
  "\\": "\\\\",
  "\n": "\\n",
  "\r": "\\r",
  "\t": "\\t",
};

function mustEscape(code: number): boolean {
  return (
    code <= 0x1f ||
    (code >= 0x7f && code <= 0x9f) ||
    code === 0x2028 ||
    code === 0x2029 ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2066 && code <= 0x2069) ||
    (code >= 0xd800 && code <= 0xdfff)
  );
}

export function escapeText(value: string): string {
  let out = "";
  // Iterate by code point so a real surrogate pair (an emoji) is kept whole and
  // only a lone surrogate, which has no character of its own, is written out.
  for (const char of value) {
    const simple = SIMPLE[char];
    if (simple !== undefined) {
      out += simple;
      continue;
    }
    const code = char.codePointAt(0) ?? 0;
    out += mustEscape(code)
      ? `\\u${code.toString(16).padStart(4, "0")}`
      : char;
  }
  return out;
}

/**
 * The same sentence the exported text carries when anything was escaped
 * (ESCAPE_NOTE in backend/app/modules/applications/safe_text.py), so a
 * citizen who sees `\\` or `\n` on the packet page is told what it means.
 */
export const ESCAPE_NOTE =
  "Note: line breaks and other control characters in the entries above are " +
  "written as escape sequences (for example \\n for a line break and \\\\ for " +
  "a backslash) so they cannot change the layout of this document. The " +
  "stored entries are unchanged.";
