"""The scan counts Aadhaar-shaped values in every place a number could have gone, read-only."""

import importlib.util
import uuid
from pathlib import Path

from sqlalchemy import func, select

from app.core.db import async_session_factory
from app.core.redaction import REDACTED
from app.modules.applications.models import ApplicationDraft
from app.modules.documents.models import ExtractedField
from app.modules.identity.models import User
from app.modules.locker.models import ApplicationCase
from app.modules.profile.models import ProfileValue
from app.modules.retention.restricted_scan import scan_restricted_values
from app.modules.vault.models import Document

SYNTHETIC = "123412341234"  # not a real number


async def _user(db) -> User:
    user = User(email=f"scan+{uuid.uuid4().hex[:8]}@rinavi.test", display_name="Scan")
    db.add(user)
    await db.flush()
    return user


def _flagged(report) -> dict[tuple[str, str], int]:
    return {(f.table, f.column): f.flagged for f in report.findings}


async def test_a_clean_database_reports_nothing() -> None:
    async with async_session_factory() as db:
        user = await _user(db)
        db.add(ProfileValue(user_id=user.id, field_key="annual_income", value="240000"))
        await db.commit()

        report = await scan_restricted_values(db)

    assert report.flagged == 0
    assert "Nothing shaped like an Aadhaar number was found." in report.lines()[-1]


async def test_every_place_is_counted_and_nothing_is_changed() -> None:
    async with async_session_factory() as db:
        user = await _user(db)
        document = Document(
            user_id=user.id,
            original_filename="a.txt",
            content_type="text/plain",
            size_bytes=10,
        )
        db.add(document)
        await db.flush()
        db.add_all(
            [
                ExtractedField(
                    document_id=document.id,
                    field_key="address",
                    value=f"4 Lane, {SYNTHETIC}",
                    confidence="low",
                    locator="line 2",
                ),
                ExtractedField(
                    document_id=document.id,
                    field_key="aadhaar_number",
                    value=REDACTED,
                    confidence="high",
                    locator="line 3",
                ),
                ExtractedField(
                    document_id=document.id,
                    field_key="full_name",
                    value="Asha Devi",
                    confidence="high",
                    locator="line 1",
                ),
                ProfileValue(
                    user_id=user.id,
                    field_key="address",
                    value="4 Lane, 1234 1234 1234",
                    correction_history=[],
                ),
                ProfileValue(
                    user_id=user.id,
                    field_key="full_name",
                    value="Asha Devi",
                    correction_history=[{"before": SYNTHETIC, "after": "Asha Devi"}],
                ),
                ApplicationDraft(
                    user_id=user.id,
                    service_slug="s",
                    service_name="S",
                    pack_version="1",
                    template_snapshot={},
                    values={"address": {"value": f"x {SYNTHETIC}", "origin": "profile"}},
                ),
                ApplicationCase(
                    user_id=user.id,
                    service_slug="s",
                    service_name="S",
                    pack_version="1",
                    packet_snapshot={"fields": [{"value": SYNTHETIC}]},
                    packet_text=f"Address: {SYNTHETIC}",
                ),
            ]
        )
        await db.commit()
        counts_before = {
            model: (await db.execute(select(func.count()).select_from(model))).scalar_one()
            for model in (ExtractedField, ProfileValue, ApplicationDraft, ApplicationCase)
        }

        report = await scan_restricted_values(db)

        flagged = _flagged(report)
        assert flagged[("extracted_fields", "value")] == 1
        assert flagged[("profile_values", "value")] == 1
        assert flagged[("profile_values", "correction_history")] == 1
        assert flagged[("application_drafts", "values")] == 1
        assert flagged[("application_cases", "packet_text")] == 1
        assert flagged[("application_cases", "packet_snapshot")] == 1
        # The marker row is fine; a restricted-key row with anything else would be flagged.
        assert flagged[("extracted_fields", "value (restricted key, not [REDACTED])")] == 0
        assert report.flagged == 6

        # Read-only: same row counts, and no line of output carries the number.
        for model, before in counts_before.items():
            after = (await db.execute(select(func.count()).select_from(model))).scalar_one()
            assert after == before
        assert SYNTHETIC not in "\n".join(report.lines())


async def test_an_unredacted_restricted_key_row_is_flagged() -> None:
    async with async_session_factory() as db:
        user = await _user(db)
        document = Document(
            user_id=user.id,
            original_filename="a.txt",
            content_type="text/plain",
            size_bytes=10,
        )
        db.add(document)
        await db.flush()
        db.add(
            ExtractedField(
                document_id=document.id,
                field_key="aadhaar_number",
                value="not twelve digits but not the marker",
                confidence="low",
                locator="line 1",
            )
        )
        await db.commit()

        report = await scan_restricted_values(db)

    assert _flagged(report)[("extracted_fields", "value (restricted key, not [REDACTED])")] == 1


async def test_batches_do_not_skip_or_repeat_rows() -> None:
    async with async_session_factory() as db:
        user = await _user(db)
        db.add_all(
            ProfileValue(
                user_id=user.id,
                field_key=f"k{i}",
                value=SYNTHETIC if i % 2 == 0 else "ok",
            )
            for i in range(7)
        )
        await db.commit()

        report = await scan_restricted_values(db, batch=2)

    finding = next(f for f in report.findings if (f.table, f.column) == ("profile_values", "value"))
    assert (finding.scanned, finding.flagged) == (7, 4)


def _load_script():
    path = Path(__file__).resolve().parents[3] / "scripts" / "scan_restricted_values.py"
    spec = importlib.util.spec_from_file_location("scan_restricted_values", path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


async def test_the_command_exits_one_when_it_finds_something_and_prints_no_value(
    capsys,
) -> None:
    module = _load_script()

    assert await module._run() == 0  # empty database

    async with async_session_factory() as db:
        user = await _user(db)
        db.add(ProfileValue(user_id=user.id, field_key="address", value=SYNTHETIC))
        await db.commit()

    assert await module._run() == 1
    out = capsys.readouterr().out
    assert "profile_values.value: scanned=1 flagged=1" in out
    assert SYNTHETIC not in out
