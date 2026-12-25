#!/usr/bin/env python3
"""Between-session wipe for the pilot (#126): account deletion for one person.

The deletion contract is docs/compliance/retention-policy.md §3, "The
between-session wipe (pilot)"; this script implements it and decides nothing.

    scripts/wipe_session.py --user <uuid>
    scripts/wipe_session.py --all

It refuses to run without one of those flags, and prints the storage root it is
about to touch before touching it. Configuration comes from the same
environment the app reads (`RINAVI_DATABASE_URL`, `RINAVI_STORAGE_DIR`); no
secret is accepted on the command line.

The counts it prints are what #144 re-derives independently: read them from the
"removed:" and "audit:" lines, not from anything this script claims in prose.
Exit code is 0 when the read-back found nothing left, 1 otherwise.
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
        description="Delete one pilot participant's account, rows and document blobs.",
    )
    target = parser.add_mutually_exclusive_group(required=True)
    target.add_argument("--user", help="the participant's user UUID")
    target.add_argument(
        "--all",
        action="store_true",
        help="wipe every account (pilot close-out); audit rows stay severed",
    )
    parser.add_argument(
        "--storage-dir",
        help="vault directory; defaults to RINAVI_STORAGE_DIR from settings",
    )
    args = parser.parse_args(argv)
    if args.user is not None:
        try:
            args.user = uuid.UUID(args.user)
        except ValueError:
            parser.error(f"--user must be a UUID, got {args.user!r}")
    return args


async def _run(args: argparse.Namespace) -> int:
    from app.core.config import get_settings
    from app.core.db import async_session_factory, engine
    from app.modules.identity.wipe import wipe_all, wipe_participant

    settings = get_settings()
    storage_root = Path(args.storage_dir or settings.storage_dir)

    print(f"storage root: {storage_root}")
    print(
        "deleting: blobs, documents, extracted fields, profile values, drafts, "
        "cases, case events, consents, sessions, credentials, pilot invites, the user row"
    )
    print("keeping: audit events, with actor_user_id set to NULL")

    async with async_session_factory() as db:
        if args.all:
            reports = await wipe_all(db, storage_root)
            for report in reports:
                for line in report.lines():
                    print(line)
            print(f"participants wiped: {len(reports)}")
        else:
            report = await wipe_participant(db, args.user, storage_root)
            for line in report.lines():
                print(line)
    await engine.dispose()
    return 0


def main(argv: list[str] | None = None) -> int:
    args = _parse_args(argv)
    from app.modules.identity.wipe import WipeVerificationError

    try:
        return asyncio.run(_run(args))
    except WipeVerificationError as exc:
        print(f"wipe failed: {exc}", file=sys.stderr)
        return 1
    except OSError as exc:
        # The blob purge runs before any row is touched, so this is the
        # runbook's retry case. Name the error class only: the message carries
        # the participant's storage path.
        print(
            f"wipe failed: storage error ({type(exc).__name__}). The blob purge runs "
            "before any row is touched. Check with scripts/verify_wipe.py, retry "
            "once, and stop the pilot if it fails again (pilot-runbook.md section 5).",
            file=sys.stderr,
        )
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
