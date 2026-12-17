"""Writing citizen-controlled text into the export and packet text safely.

The export is plain text with one record per line, and the same text is stored
with the packet. A value typed by the citizen, a value read from their documents
and an uploaded filename are all free text, so any of them could carry a line
break and start a line that looks like another field, a heading or the
declaration. This module is applied where the text is written. It never changes
what is stored.

The scheme is a plain backslash escape, so it is lossless and reversible:

- a backslash is written ``\\\\``;
- a line feed, carriage return and tab are written ``\\n``, ``\\r`` and ``\\t``;
- every other control character, the Unicode line and paragraph separators,
  lone surrogates and the bidirectional embedding, override and isolate
  characters are written ``\\uXXXX``.

Everything else is kept as typed, including Devanagari, emoji and the zero-width
joiners that Indic scripts use. Ordinary values (no backslash and none of the
characters above) come out exactly as they went in.
"""

import re
import unicodedata

_SIMPLE = {"\\": "\\\\", "\n": "\\n", "\r": "\\r", "\t": "\\t"}
# Embeddings, overrides and isolates can make a line read differently from how
# it is stored. The plain left-to-right and right-to-left marks are left alone.
_BIDI_CONTROLS = {
    *(chr(code) for code in range(0x202A, 0x202F)),
    *(chr(code) for code in range(0x2066, 0x206A)),
}
_ESCAPE = re.compile(r"\\(?:([\\nrt])|u([0-9a-f]{4})|U([0-9a-f]{8}))")


def _must_escape(char: str) -> bool:
    return (
        char in _BIDI_CONTROLS
        or unicodedata.category(char) in {"Cc", "Cs", "Zl", "Zp"}
    )


def escape_text(value: str) -> str:
    out: list[str] = []
    for char in value:
        simple = _SIMPLE.get(char)
        if simple is not None:
            out.append(simple)
        elif _must_escape(char):
            code = ord(char)
            out.append(f"\\u{code:04x}" if code <= 0xFFFF else f"\\U{code:08x}")
        else:
            out.append(char)
    return "".join(out)


def unescape_text(value: str) -> str:
    """The inverse of ``escape_text``; used by tests and to prove losslessness."""

    def replace(match: re.Match[str]) -> str:
        simple, short, long = match.groups()
        if simple is not None:
            return {"\\": "\\", "n": "\n", "r": "\r", "t": "\t"}[simple]
        return chr(int(short or long, 16))

    return _ESCAPE.sub(replace, value)


def list_item(value: str) -> str:
    """One item of a comma-separated list, so it cannot pass for two.

    A filename such as ``a.pdf, b.pdf`` would otherwise read as two documents.
    An item with a comma or a double quote is wrapped in double quotes, with any
    inner double quote written ``\\"``; other items are written as they are.
    """
    escaped = escape_text(value)
    if "," not in escaped and '"' not in escaped:
        return escaped
    return '"' + escaped.replace('"', '\\"') + '"'


ESCAPE_NOTE = (
    "Note: line breaks and other control characters in the entries above are "
    "written as escape sequences (for example \\n for a line break and \\\\ for "
    "a backslash) so they cannot change the layout of this document. The "
    "stored entries are unchanged."
)
