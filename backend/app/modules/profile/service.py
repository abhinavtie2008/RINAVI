import uuid
from typing import Any, cast

from sqlalchemy import CursorResult, delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.privacy import RESTRICTED_PROFILE_FIELD_KEYS, is_restricted_field_key
from app.modules.documents.models import ExtractedField
from app.modules.identity.models import User, utcnow
from app.modules.profile.models import ProfileStatus, ProfileValue
from app.modules.vault.models import Document, DocumentStatus


class PromoteError(ValueError):
    pass


class TransitionError(ValueError):
    pass


async def list_values(db: AsyncSession, user: User) -> list[ProfileValue]:
    result = await db.execute(
        select(ProfileValue)
        .where(
            ProfileValue.user_id == user.id,
            ProfileValue.field_key.not_in(RESTRICTED_PROFILE_FIELD_KEYS),
        )
        .order_by(ProfileValue.field_key)
    )
    return list(result.scalars())


async def get_own_value(
    db: AsyncSession, user: User, value_id: uuid.UUID
) -> ProfileValue | None:
    result = await db.execute(
        select(ProfileValue).where(
            ProfileValue.id == value_id,
            ProfileValue.user_id == user.id,
            ProfileValue.field_key.not_in(RESTRICTED_PROFILE_FIELD_KEYS),
        )
    )
    return result.scalar_one_or_none()


async def get_owned_value_for_deletion(
    db: AsyncSession, user: User, value_id: uuid.UUID
) -> ProfileValue | None:
    """Owner-scoped lookup for erasure, including restricted field keys.

    The read routes hide restricted keys, but a citizen must still be able to
    erase a legacy value that was stored before the restriction existed.
    """
    result = await db.execute(
        select(ProfileValue).where(
            ProfileValue.id == value_id,
            ProfileValue.user_id == user.id,
        )
    )
    return result.scalar_one_or_none()


async def get_values_by_key(
    db: AsyncSession, user_id: uuid.UUID
) -> dict[str, ProfileValue]:
    """Every profile value the user holds, keyed by field.

    Takes a plain id rather than the ``User`` instance so the promote merge can
    be re-run after a rollback, which expires loaded ORM instances.
    """
    result = await db.execute(
        select(ProfileValue).where(ProfileValue.user_id == user_id)
    )
    return {value.field_key: value for value in result.scalars()}


async def _merge_document_fields(
    db: AsyncSession, user_id: uuid.UUID, document_id: uuid.UUID
) -> list[ProfileValue]:
    result = await db.execute(
        select(ExtractedField)
        .where(ExtractedField.document_id == document_id)
        .order_by(ExtractedField.field_key)
    )
    fields = list(result.scalars())

    by_key = await get_values_by_key(db, user_id)

    for field in fields:
        if is_restricted_field_key(field.field_key):
            continue
        current = by_key.get(field.field_key)
        if current is not None and current.status == ProfileStatus.CONFIRMED:
            continue
        if current is None:
            current = ProfileValue(
                user_id=user_id, field_key=field.field_key, value=field.value
            )
            db.add(current)
            by_key[field.field_key] = current
        current.value = field.value
        current.status = ProfileStatus.UNCONFIRMED
        current.source_document_id = document_id
        current.source_locator = field.locator
        current.confidence = field.confidence
        current.stale_reason = None
        current.updated_at = utcnow()

    await db.flush()
    return [
        value
        for value in sorted(by_key.values(), key=lambda item: item.field_key)
        if not is_restricted_field_key(value.field_key)
    ]


async def promote_document(
    db: AsyncSession, user: User, document: Document
) -> list[ProfileValue]:
    if document.status != DocumentStatus.PROCESSED:
        raise PromoteError("Document has no extracted fields to promote")

    # Captured before the flush that can fail: a rollback expires every instance
    # this session loaded, so user.id and document.id could not be read after it.
    user_id = user.id
    document_id = document.id
    try:
        return await _merge_document_fields(db, user_id, document_id)
    except IntegrityError as exc:
        # (user_id, field_key) is unique. Two promotes of the same document can
        # both see "no value yet" and then collide on the insert; the loser
        # merges into the winner's rows instead of returning a 500.
        await db.rollback()
        try:
            return await _merge_document_fields(db, user_id, document_id)
        except IntegrityError:
            raise PromoteError(
                "Profile changed while promoting; try again"
            ) from exc


async def confirm_value(db: AsyncSession, value: ProfileValue) -> None:
    if value.status != ProfileStatus.UNCONFIRMED:
        raise TransitionError("Only unconfirmed values can be confirmed")
    value.status = ProfileStatus.CONFIRMED
    value.updated_at = utcnow()
    await db.flush()


async def correct_value(db: AsyncSession, value: ProfileValue, new_value: str) -> None:
    history = list(value.correction_history)
    history.append({"old_value": value.value, "corrected_at": utcnow().isoformat()})
    value.correction_history = history
    value.value = new_value
    value.status = ProfileStatus.CONFIRMED
    # The confirmed value is now the citizen's, not the document's. Keeping
    # the source link would let a later document deletion mark a value they
    # typed themselves as stale, and a correction made on a stale value would
    # carry its stale_reason forever.
    value.source_document_id = None
    value.source_locator = None
    value.confidence = None
    value.stale_reason = None
    value.updated_at = utcnow()
    await db.flush()


async def reject_value(db: AsyncSession, value: ProfileValue) -> None:
    if value.status == ProfileStatus.CONFIRMED:
        raise TransitionError("Confirmed values cannot be rejected")
    await db.delete(value)
    await db.flush()


async def delete_all_values(db: AsyncSession, user: User) -> int:
    """Delete every profile value the user owns, restricted keys included."""
    result = await db.execute(
        delete(ProfileValue).where(ProfileValue.user_id == user.id)
    )
    await db.flush()
    return cast(CursorResult[Any], result).rowcount or 0


async def delete_value(db: AsyncSession, value: ProfileValue) -> None:
    """Delete one owned profile value, including a confirmed one."""
    await db.delete(value)
    await db.flush()


async def mark_values_stale(
    db: AsyncSession, user: User, document_id: uuid.UUID
) -> None:
    result = await db.execute(
        select(ProfileValue).where(
            ProfileValue.user_id == user.id,
            ProfileValue.source_document_id == document_id,
        )
    )
    for value in result.scalars():
        value.status = ProfileStatus.STALE
        value.stale_reason = "source_document_deleted"
        value.source_document_id = None
        value.source_locator = None
        value.updated_at = utcnow()
    await db.flush()
