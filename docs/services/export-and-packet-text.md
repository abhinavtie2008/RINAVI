# Export and packet text: how citizen-controlled text is written

The exported draft text is plain text with one record per line. The same text is
stored with the locker packet when a draft is finished. It is also what the draft
page shows under "Preview final draft". It must stay a faithful, readable record
of the draft: nothing the citizen types, nothing read from their documents and no
uploaded filename may add a line, a heading or a declaration of its own.

## What is user-controlled

| Where it appears | Source | Handling |
|---|---|---|
| Field lines: `- {label}: {value} ({source})` | A value the citizen typed (`PUT .../fields/{id}`, up to 500 characters) or a confirmed profile value read from their documents | `value` is escaped; label and source label come from the reviewed pack and the code |
| Evidence lines: `- {group}: {file}, {file}` | The original filename of an uploaded document (up to 255 characters) | Each filename is escaped and, if it contains a comma or a double quote, quoted |
| Heading, service name, pack version, official-channel steps, declaration status, the NOT-a-submission notices | The pack and the code | Not escaped. A test keeps every pack string free of anything that would need it |

Everything else in the packet (reference numbers, acknowledgement numbers, notes)
is not part of the exported text.

## The escape

A backslash escape that can be reversed exactly:

- `\` is written `\\`.
- A line feed, carriage return and tab are written `\n`, `\r`, `\t`.
- Every other control character (including NUL, VT, FF, the file, group, record
  and unit separators, DEL, and the C1 controls such as NEL), the Unicode line and
  paragraph separators (U+2028, U+2029), lone surrogates and the bidirectional
  embedding, override and isolate characters (U+202A to U+202E, U+2066 to U+2069)
  are written `\uXXXX` (`\UXXXXXXXX` above the basic plane).
- Everything else is kept as typed: Devanagari, other scripts, emoji, and the
  zero-width joiners Indic text needs.

A value with none of those characters and no backslash comes out exactly as it
went in. When anything was escaped, one note line is added after the Evidence
section saying so. The stored value is never changed: the draft's values, the
structured `packet_snapshot` and the uploaded document's name stay exactly as
entered. The escape is applied where the text is written (`safe_text.py`,
`build_export`) and where the packet page displays the same values
(`apps/web/src/lib/safeText.ts`).

The packet page shows the structured snapshot, not the text. It escapes the same
characters so the two agree. When anything on the page was escaped
(a backslash counts), the page carries the same one-line note as the text, so a
citizen who sees `\\` or `\n` knows what it means. Tests check that every snapshot field and filename
appears, escaped, in the text, and that the first line, the last line, the
headings and the declaration line are exactly what the draft says.

## Limits

- A value can still contain ordinary text that looks like structure on its own
  line, such as `Asha Devi (profile)`. It is the citizen's own text on its own
  line, and the real source label is always the last thing on the line.
- The escape protects the text export and the packet page. Other pages that show a
  filename (the vault, the profile) render it as ordinary page text and are not
  part of this.
- A filename containing a NUL character is not exercised against Postgres, which
  does not store it in a text column, so such an upload may fail at the database
  before it reaches the export. That is a storage question, not an export one.
- Printing the packet page prints what the page shows.
