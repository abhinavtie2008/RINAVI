#!/usr/bin/env python3
"""Verify a between-session wipe from the outside (#144).

The wipe in #126 prints what it removed; this command reads what is left. It
takes the same `--user` and storage root as `scripts/wipe_session.py`, counts
every user-scoped table and the participant's blob directory, and prints every
count so the operator can paste the output into the session log. Pass
`--label` to include an unconsumed invite, which has no user_id of its own.

    scripts/verify_wipe.py --user <uuid> --label P07
    scripts/verify_wipe.py --user <uuid> --label P07 --storage-dir /srv/rinavi/vault

Configuration comes from the same environment the app reads
(`RINAVI_DATABASE_URL`, `RINAVI_STORAGE_DIR`); no secret is accepted on the
command line. Exit code is 0 when nothing survived, 1 when something did and
the failing counts or files are named.
"""

import argparse
import asyncio
import sys
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))


def _parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Read back a between-session wipe: rows and blobs that should be gone.",
    )
    parser.add_argument("--user", required=True, help="the participant's user UUID")
    parser.add_argument(
        "--label",
        help="pilot session label (for example P07); also checks unconsumed invites",
    )
    parser.add_argument(
        "--storage-dir",
        help="vault directory; defaults to RINAVI_STORAGE_DIR from settings",
    )
    args = parser.parse_args(argv)
    try:
        args.user = uuid.UUID(args.user)
    except ValueError:
        parser.error(f"--user must be a UUID, got {args.user!r}")
    return args


async def _run(args: argparse.Namespace) -> int:
    from app.core.config import get_settings
    from app.core.db import async_session_factory, engine
    from app.modules.identity.wipe_verify import verify_participant

    settings = get_settings()
    storage_root = Path(args.storage_dir or settings.storage_dir)

    async with async_session_factory() as db:
        report = await verify_participant(
            db, args.user, storage_root, label=args.label
        )

    await engine.dispose()
    for line in report.lines():
        print(line)
    return 0 if report.ok else 1


def main(argv: list[str] | None = None) -> int:
    args = _parse_args(argv)
    try:
        return asyncio.run(_run(args))
    except ValueError as exc:
        print(f"verify failed: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
