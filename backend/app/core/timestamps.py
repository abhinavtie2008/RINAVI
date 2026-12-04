"""How the API writes a timestamp.

Every timestamp is stored as naive UTC (`utcnow()`), and Pydantic writes a
naive datetime without a zone: `2026-11-12T16:30:00`. A browser parses that as
*local* time, so a citizen in India saw every case and consent time 5.5 hours
early. `UtcDatetime` writes the same instant with an explicit `Z`, so
`new Date(value)` is right in any zone.
"""

from datetime import UTC, datetime
from typing import Annotated

from pydantic import PlainSerializer


def as_utc_iso(value: datetime) -> str:
    # A naive value is UTC by this codebase's convention; an aware one is
    # converted, so the output never depends on the server's own zone.
    if value.tzinfo is None:
        value = value.replace(tzinfo=UTC)
    return value.astimezone(UTC).isoformat().replace("+00:00", "Z")


UtcDatetime = Annotated[
    datetime, PlainSerializer(as_utc_iso, return_type=str, when_used="json")
]
