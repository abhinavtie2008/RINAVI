from datetime import UTC, datetime, timedelta, timezone

from pydantic import BaseModel

from app.core.timestamps import UtcDatetime


class Stamped(BaseModel):
    at: UtcDatetime
    later: UtcDatetime | None = None


def test_naive_datetime_is_written_as_utc_with_a_zone() -> None:
    # Storage is naive UTC; without a suffix a browser reads it as local time.
    stamped = Stamped(at=datetime(2026, 11, 12, 16, 30))

    assert stamped.model_dump(mode="json") == {"at": "2026-11-12T16:30:00Z", "later": None}


def test_aware_datetime_is_converted_to_utc() -> None:
    ist = timezone(timedelta(hours=5, minutes=30))

    stamped = Stamped(at=datetime(2026, 11, 12, 22, 0, tzinfo=ist))

    assert stamped.model_dump(mode="json")["at"] == "2026-11-12T16:30:00Z"


def test_microseconds_are_kept_and_an_optional_value_is_serialised() -> None:
    stamped = Stamped(
        at=datetime(2026, 11, 12, 16, 30, 5, 250000, tzinfo=UTC),
        later=datetime(2026, 11, 13, 0, 0),
    )

    assert stamped.model_dump(mode="json") == {
        "at": "2026-11-12T16:30:05.250000Z",
        "later": "2026-11-13T00:00:00Z",
    }


def test_python_mode_keeps_the_datetime_object() -> None:
    moment = datetime(2026, 11, 12, 16, 30)

    assert Stamped(at=moment).model_dump()["at"] == moment
