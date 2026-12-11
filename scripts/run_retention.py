#!/usr/bin/env python3
"""One retention pass: dead sessions, unused pilot invites and orphaned blobs.

    scripts/run_retention.py --dry-run             # count only, delete nothing
    scripts/run_retention.py                       # delete and report
    scripts/run_retention.py --only blobs          # one step (repeatable)
    scripts/run_retention.py --blob-grace-minutes 120

Deletes, each counted in the output:

* sessions that are expired or revoked (same rule as `scripts/sweep_sessions.py`);
* pilot invites that were never used and are expired or revoked (a used invite
  goes with its account);
* blob files under the storage directory with no document row, older than the
  grace period (default 60 minutes, minimum 5, so an upload in flight is never
  mistaken for an orphan). Files that do not look like `<uuid>/<uuid>.bin` are
  left alone and counted.

Document rows whose file is missing are counted and never deleted. Audit events
are never touched unless `--audit-older-than-days N` is given: how long the
security record is kept is an owner decision (retention-policy §5), so this is
opt-in, leaves one `retention.audit_pruned` event behind, and obeys `--dry-run`.

Safe to run twice and safe to run on a schedule (cron or a systemd timer): the
second run finds nothing. Configuration comes from the environment the app
reads (`RINAVI_DATABASE_URL`, `RINAVI_STORAGE_DIR`); nothing secret is accepted
on the command line. Exit code 0 on success, 1 if an orphaned blob could not be
removed.
"""

import argparse
import asyncio
import sys
from datetime import timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))

STEPS = ("sessions", "invites", "blobs")
MIN_BLOB_GRACE_MINUTES = 5


def _grace(value: str) -> int:
    minutes = int(value)
    if minutes < MIN_BLOB_GRACE_MINUTES:
        raise argparse.ArgumentTypeError(
            f"must be at least {MIN_BLOB_GRACE_MINUTES} minutes: a younger file may be an "
            "upload whose row has not committed yet"
        )
    return minutes


def _days(value: str) -> int:
    days = int(value)
    if days < 1:
        raise argparse.ArgumentTypeError("must be at least 1 day")
    return days


def _parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Delete dead sessions, unused pilot invites and orphaned blobs.",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="count what would be deleted and delete nothing",
    )
    parser.add_argument(
        "--only",
        action="append",
        choices=STEPS,
        help="run only this step; repeat to run several (default: all three)",
    )
    parser.add_argument(
        "--blob-grace-minutes",
        type=_grace,
        default=60,
        help="leave orphan candidates younger than this alone (default 60)",
    )
    parser.add_argument(
        "--audit-older-than-days",
        type=_days,
        default=None,
        help="also delete audit events older than this; off unless given",
    )
    return parser.parse_args(argv)


async def _run(args: argparse.Namespace) -> int:
    from app.core.config import get_settings
    from app.core.db import async_session_factory, engine
    from app.modules.retention.runner import run_retention

    settings = get_settings()
    audit = (
        None if args.audit_older_than_days is None else timedelta(days=args.audit_older_than_days)
    )
    async with async_session_factory() as db:
        report = await run_retention(
            db,
            Path(settings.storage_dir),
            dry_run=args.dry_run,
            blob_grace=timedelta(minutes=args.blob_grace_minutes),
            audit_older_than=audit,
            only=frozenset(args.only) if args.only else None,
        )
    for line in report.lines():
        print(line)
    await engine.dispose()
    return 1 if report.failed else 0


def main(argv: list[str] | None = None) -> int:
    return asyncio.run(_run(_parse_args(argv)))


if __name__ == "__main__":
    raise SystemExit(main())
