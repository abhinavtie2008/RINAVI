#!/usr/bin/env python3
"""Issue, re-issue or revoke a pilot sign-in invite (#103, D10).

The URL prints once. Its token lives in the fragment (after #), so the
browser never sends it to the server or a proxy access log; the web page
exchanges it in a JSON body and clears the fragment immediately.

    scripts/pilot_invite.py issue --label P07
    scripts/pilot_invite.py reissue --label P07
    scripts/pilot_invite.py revoke --label P07

Configuration comes from the same environment as the app. Both commands
refuse to run unless RINAVI_PILOT_INVITES_ENABLED is true; issue also refuses
when dev sign-in is on, because that would make the invite gate optional.
"""

import argparse
import asyncio
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))


def _parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Issue or revoke a single-use pilot sign-in invite.",
    )
    parser.add_argument(
        "command", choices=("issue", "reissue", "revoke"), help="what to do",
    )
    parser.add_argument(
        "--label", required=True, help="short session label, for example P07",
    )
    return parser.parse_args(argv)


def _require_pilot_mode() -> None:
    from app.core.config import get_settings

    settings = get_settings()
    if not settings.pilot_invites_enabled:
        raise SystemExit(
            "refusing: RINAVI_PILOT_INVITES_ENABLED is not true"
        )
    if settings.dev_signin_enabled:
        raise SystemExit(
            "refusing: dev sign-in is enabled; turn it off before issuing invites"
        )


async def _run(args: argparse.Namespace) -> int:
    from app.core.config import get_settings
    from app.core.db import async_session_factory, engine
    from app.modules.identity import service

    settings = get_settings()
    _require_pilot_mode()
    label = service.normalize_pilot_label(args.label)

    async with async_session_factory() as db:
        if args.command == "revoke":
            invites, sessions = await service.revoke_pilot_label(db, label)
            await db.commit()
            print(f"revoked invites: {invites}")
            print(f"revoked sessions: {sessions}")
        else:
            invite, token = await service.issue_pilot_invite(
                db, label, reissued=args.command == "reissue"
            )
            await db.commit()
            base = settings.pilot_invite_base_url.rstrip("/")
            print(f"label: {invite.label}")
            print(f"expires: {invite.expires_at.isoformat()} UTC")
            print(f"invite: {base}/invite#token={token}")
    await engine.dispose()
    return 0


def main(argv: list[str] | None = None) -> int:
    args = _parse_args(argv)
    try:
        return asyncio.run(_run(args))
    except ValueError as exc:
        print(f"invite failed: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
