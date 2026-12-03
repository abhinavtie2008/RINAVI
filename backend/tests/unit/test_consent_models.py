import pytest
from sqlalchemy import CheckConstraint, Table
from sqlalchemy.exc import IntegrityError

from app.core.db import async_session_factory
from app.modules.consent.models import (
    PURPOSE_CHECK_SQL,
    ConsentRecord,
)
from app.modules.consent.purposes import CONSENT_PURPOSES
from app.modules.identity import service as identity_service


async def test_raw_insert_of_an_unknown_purpose_is_refused() -> None:
    # The API refuses anything outside the four (#117), but only the schema is
    # the last line: a direct write, a backfill or a future importer must not
    # be able to store a purpose no guard will ever match (#134).
    async with async_session_factory() as db:
        user = await identity_service.get_or_create_user(db, "citizen@example.com")
        await db.commit()
        db.add(
            ConsentRecord(
                user_id=user.id, purpose="not.a.purpose", policy_version="1.0"
            )
        )
        with pytest.raises(IntegrityError):
            await db.commit()
        await db.rollback()


async def test_raw_insert_of_a_documented_purpose_is_accepted() -> None:
    # The constraint must not be so strict that a legitimate grant fails.
    async with async_session_factory() as db:
        user = await identity_service.get_or_create_user(db, "citizen@example.com")
        await db.commit()
        db.add(
            ConsentRecord(
                user_id=user.id,
                purpose="documents.processing",
                policy_version="1.0",
            )
        )
        await db.commit()


def test_constraint_text_lists_exactly_the_purposes() -> None:
    # One source of truth: the CHECK is built from CONSENT_PURPOSES, so this
    # fails if the text is ever hand-written and drifts from the tuple.
    table = ConsentRecord.__table__
    assert isinstance(table, Table)
    constraint = next(
        constraint
        for constraint in table.constraints
        if getattr(constraint, "name", None) == "ck_consent_records_purpose"
    )
    assert isinstance(constraint, CheckConstraint)
    assert " ".join(str(constraint.sqltext).split()) == PURPOSE_CHECK_SQL
    assert PURPOSE_CHECK_SQL == (
        "purpose IN (" + ", ".join(f"'{p}'" for p in CONSENT_PURPOSES) + ")"
    )
