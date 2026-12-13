"""Count stored values that are shaped like an Aadhaar number. Read-only.

Before #240 an Aadhaar-shaped number could be stored inside another extracted
field (an address that wrapped onto the identifier line) and then travel into
the profile, a draft and a prepared packet. New writes no longer do that; this
finds out whether any older row still holds one, so the owner can decide what
to do before a pilot (docs/compliance/data-map.md).

What it does and does not do, on purpose:

* it only reads. It never updates or deletes, and it opens no write path;
* it reports counts per table and column, **never a value, a row id or a
  user**, so its output is safe to paste into a ticket;
* "shaped like" means twelve digits, contiguous or in the groups of four printed
  on the card. A phone number with a country code or a reference number has the
  same shape, so a count is a reason to look, not proof of an Aadhaar number;
* it walks JSON columns as Python values, so it behaves the same on SQLite and
  PostgreSQL.
"""

import re
from collections.abc import Iterator
from dataclasses import dataclass
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.privacy import RESTRICTED_PROFILE_FIELD_KEYS
from app.core.redaction import REDACTED
from app.modules.applications.models import ApplicationDraft
from app.modules.documents.models import ExtractedField
from app.modules.locker.models import ApplicationCase
from app.modules.profile.models import ProfileValue

# Same shape as the pattern extraction strips from new values; a unit test keeps
# the two equal.
TWELVE_DIGITS = re.compile(r"(?<!\d)(?:\d{4}[ -]\d{4}[ -]\d{4}|\d{12})(?!\d)")
DEFAULT_BATCH = 500


def _strings(value: Any) -> Iterator[str]:
    """Every string inside a JSON value, keys included."""
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for key, item in value.items():
            yield str(key)
            yield from _strings(item)
    elif isinstance(value, list | tuple):
        for item in value:
            yield from _strings(item)


def holds_twelve_digits(value: Any) -> bool:
    return any(TWELVE_DIGITS.search(text) is not None for text in _strings(value))


@dataclass(frozen=True)
class Finding:
    table: str
    column: str
    scanned: int
    flagged: int


@dataclass(frozen=True)
class ScanReport:
    findings: tuple[Finding, ...]

    @property
    def flagged(self) -> int:
        return sum(f.flagged for f in self.findings)

    def lines(self) -> list[str]:
        out = [
            f"{f.table}.{f.column}: scanned={f.scanned} flagged={f.flagged}"
            for f in self.findings
        ]
        if self.flagged:
            out.append(
                f"{self.flagged} row(s) hold something shaped like an Aadhaar number "
                "(twelve digits; a phone number or reference number looks the same). "
                "Nothing was changed. Decide how to remediate before any pilot "
                "(docs/compliance/data-map.md §3.3, 'Values stored before #240')."
            )
        else:
            out.append("Nothing shaped like an Aadhaar number was found.")
        return out


async def _scan(
    db: AsyncSession,
    table: str,
    model: Any,
    columns: tuple[str, ...],
    *,
    batch: int,
) -> list[Finding]:
    """Scan `columns` of `model` in primary-key order, `batch` rows at a time."""
    pk = model.id
    scanned = 0
    flagged = dict.fromkeys(columns, 0)
    after = None
    while True:
        query = select(pk, *(getattr(model, c) for c in columns)).order_by(pk).limit(batch)
        if after is not None:
            query = query.where(pk > after)
        rows = (await db.execute(query)).all()
        if not rows:
            break
        for row in rows:
            scanned += 1
            for column, value in zip(columns, row[1:], strict=True):
                if holds_twelve_digits(value):
                    flagged[column] += 1
        after = rows[-1][0]
    return [Finding(table, c, scanned, flagged[c]) for c in columns]


async def _restricted_key_rows(
    db: AsyncSession, table: str, model: Any, *, batch: int
) -> Finding:
    """Rows stored under a restricted key (the Aadhaar field) with anything but the marker."""
    scanned = 0
    flagged = 0
    after = None
    while True:
        query = (
            select(model.id, model.value)
            .where(model.field_key.in_(sorted(RESTRICTED_PROFILE_FIELD_KEYS)))
            .order_by(model.id)
            .limit(batch)
        )
        if after is not None:
            query = query.where(model.id > after)
        rows = (await db.execute(query)).all()
        if not rows:
            break
        for _row_id, value in rows:
            scanned += 1
            if value != REDACTED:
                flagged += 1
        after = rows[-1][0]
    return Finding(table, "value (restricted key, not [REDACTED])", scanned, flagged)


async def scan_restricted_values(
    db: AsyncSession, *, batch: int = DEFAULT_BATCH
) -> ScanReport:
    findings: list[Finding] = []
    findings += await _scan(db, "extracted_fields", ExtractedField, ("value",), batch=batch)
    findings.append(await _restricted_key_rows(db, "extracted_fields", ExtractedField, batch=batch))
    findings += await _scan(
        db, "profile_values", ProfileValue, ("value", "correction_history"), batch=batch
    )
    findings.append(await _restricted_key_rows(db, "profile_values", ProfileValue, batch=batch))
    findings += await _scan(db, "application_drafts", ApplicationDraft, ("values",), batch=batch)
    findings += await _scan(
        db, "application_cases", ApplicationCase, ("packet_text", "packet_snapshot"), batch=batch
    )
    return ScanReport(tuple(findings))
