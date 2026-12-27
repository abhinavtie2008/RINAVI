"""The web app recognises an empty upload by one exact string.

The API answers a zero-byte upload with 422 and `File is empty`; the web app
shows its own empty-file message only for that status and detail. If either
side is reworded alone, a citizen would silently get a generic message again,
so this pins the two copies together.
"""

import re
from pathlib import Path

from app.modules.vault import validation

WEB_VAULT_LIB = Path(__file__).resolve().parents[3] / "apps/web/src/lib/vault.ts"


def test_web_and_api_agree_on_the_empty_file_detail() -> None:
    source = WEB_VAULT_LIB.read_text(encoding="utf-8")
    match = re.search(r'EMPTY_FILE_DETAIL\s*=\s*"([^"]+)"', source)
    assert match is not None, "apps/web/src/lib/vault.ts must export EMPTY_FILE_DETAIL"
    assert match.group(1) == validation.EMPTY_FILE_DETAIL
