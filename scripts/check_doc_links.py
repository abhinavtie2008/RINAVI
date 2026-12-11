#!/usr/bin/env python3
"""Fail when a relative link in a repository Markdown file points at nothing.

Checks the Markdown files at the repository root, under `docs/` and under
`.github/`. Only links to files and folders in this repository are checked:
web links, `mailto:` and in-page `#anchors` are skipped (a web link can be
down for reasons that are not a documentation mistake, and anchor spelling
differs between renderers). Links inside fenced code blocks and inline code
are ignored. A link to a file whose `#fragment` is wrong still passes.

Exit status 0 means every checked link resolves; 1 lists the broken ones.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parent.parent
# [text](target) and ![alt](target); the target ends at whitespace or ")".
LINK = re.compile(r"!?\[[^\]\n]*\]\(\s*<?([^)\s>]+)>?(?:\s+\"[^\"]*\")?\s*\)")
FENCE = re.compile(r"^\s*(```|~~~)")
INLINE_CODE = re.compile(r"`[^`\n]*`")
SKIP_PREFIXES = ("http://", "https://", "mailto:", "tel:", "#", "data:")


def markdown_files() -> list[Path]:
    files = sorted(ROOT.glob("*.md"))
    for top in ("docs", ".github"):
        files += sorted((ROOT / top).rglob("*.md"))
    return files


def broken_links(path: Path) -> list[tuple[int, str]]:
    broken: list[tuple[int, str]] = []
    in_fence = False
    for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
        if FENCE.match(line):
            in_fence = not in_fence
            continue
        if in_fence:
            continue
        for match in LINK.finditer(INLINE_CODE.sub("", line)):
            target = match.group(1)
            if target.startswith(SKIP_PREFIXES):
                continue
            relative = unquote(target.split("#", 1)[0].split("?", 1)[0])
            if not relative:
                continue
            base = ROOT if relative.startswith("/") else path.parent
            resolved = (base / relative.lstrip("/")).resolve()
            try:
                resolved.relative_to(ROOT)
            except ValueError:
                broken.append((number, f"{target} (leaves the repository)"))
                continue
            if not resolved.exists():
                broken.append((number, target))
    return broken


def main() -> int:
    failures = 0
    files = markdown_files()
    for path in files:
        for number, target in broken_links(path):
            failures += 1
            print(f"{path.relative_to(ROOT).as_posix()}:{number}: broken link -> {target}")
    if failures:
        print(f"\n{failures} broken link(s) in {len(files)} Markdown files.")
        return 1
    print(f"All relative links resolve in {len(files)} Markdown files.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
