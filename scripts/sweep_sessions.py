#!/usr/bin/env python3
"""Delete expired and revoked session rows, and report how many (retention-policy §4).

    scripts/sweep_sessions.py --dry-run     # count only, delete nothing
    scripts/sweep_sessions.py               # delete and report

Only the `sessions` table is touched: live sessions, accounts and audit events
are left alone (how long audit rows are kept is a policy decision, not this
command's). Safe to run twice: the second run deletes nothing. Configuration
comes from the same environment the app reads (`RINAVI_DATABASE_URL`); no secret
is accepted on the command line.

Exit code is 0 on success.
"""

import argparse
import asyncio
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))


def _parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Delete expired and revoked session rows and report the counts.",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="count what would be deleted and delete nothing",
    )
    return parser.parse_args(argv)


async def _run(args: argparse.Namespace) -> int:
    from app.core.db import async_session_factory, engine
    from app.modules.identity.sweep import sweep_sessions

    async with async_session_factory() as db:
        report = await sweep_sessions(db, dry_run=args.dry_run)
    for line in report.lines():
        print(line)
    await engine.dispose()
    return 0


def main(argv: list[str] | None = None) -> int:
    return asyncio.run(_run(_parse_args(argv)))


if __name__ == "__main__":
    raise SystemExit(main())
