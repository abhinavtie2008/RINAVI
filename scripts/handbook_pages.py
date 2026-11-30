#!/usr/bin/env python3
"""Reads the page each handbook chapter heading starts on.

Called by scripts/build_handbook.mjs; not meant to be run by hand, though it can
be: scripts/handbook_pages.py <pdf> <entries.json> prints one JSON object.

A chapter heading extracts from the PDF as a single line, "N Title" (the number
span and the title span share one <h2>), so a page matches only where a heading
actually starts - not where the chapter is mentioned.
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

from pypdf import PdfReader


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        print("usage: handbook_pages.py <pdf> <entries.json>", file=sys.stderr)
        return 2
    pdf, entries_path = Path(argv[0]), Path(argv[1])
    entries = json.loads(entries_path.read_text(encoding="utf-8"))
    pages = [(page.extract_text() or "") for page in PdfReader(str(pdf)).pages]

    found: dict[str, int] = {}
    missing: list[int] = []
    ambiguous: list[list[object]] = []
    for entry in entries:
        number, title = int(entry["n"]), str(entry["title"])
        pattern = re.compile(
            r"^\s*" + str(number) + r"\s+" + re.escape(title) + r"\s*$", re.I | re.M
        )
        hits = [index for index, text in enumerate(pages, 1) if pattern.search(text)]
        if not hits:
            missing.append(number)
        elif len(hits) > 1:
            ambiguous.append([number, hits])
        else:
            found[str(number)] = hits[0]

    json.dump(
        {"pages": found, "total": len(pages), "missing": missing, "ambiguous": ambiguous},
        sys.stdout,
    )
    sys.stdout.write("\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
