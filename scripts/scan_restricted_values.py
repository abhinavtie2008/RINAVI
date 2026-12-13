#!/usr/bin/env python3
"""Count stored values shaped like an Aadhaar number. Read-only; prints counts only.

    scripts/scan_restricted_values.py

Run it against the database the app uses (`RINAVI_DATABASE_URL`) before any
pilot, once after upgrading past #240. It reads these places and reports, per
table and column, how many rows were scanned and how many were flagged:
`extracted_fields.value`, `profile_values.value` and `correction_history`,
`application_drafts.values`, `application_cases.packet_text` and
`packet_snapshot`.

It never prints a value, a row id or a user, and it never writes. "Shaped like"
means twelve digits, contiguous or grouped by four; a phone number with a
country code looks the same, so a count is a reason to look, not proof.

Exit code 0 when nothing was flagged, 1 when something was. Fixing what it
finds is a separate decision that needs the owner (docs/compliance/data-map.md).
"""

import asyncio
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))


async def _run() -> int:
    from app.core.db import async_session_factory, engine
    from app.modules.retention.restricted_scan import scan_restricted_values

    async with async_session_factory() as db:
        report = await scan_restricted_values(db)
    for line in report.lines():
        print(line)
    await engine.dispose()
    return 1 if report.flagged else 0


def main() -> int:
    return asyncio.run(_run())


if __name__ == "__main__":
    raise SystemExit(main())
