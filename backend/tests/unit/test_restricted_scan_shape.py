"""The scan's notion of "Aadhaar-shaped" matches extraction's, and it reads JSON safely."""

import pytest

from app.modules.documents import extraction
from app.modules.retention.restricted_scan import (
    TWELVE_DIGITS,
    ScanReport,
    holds_twelve_digits,
)


def test_the_pattern_is_the_one_extraction_strips() -> None:
    assert TWELVE_DIGITS.pattern == extraction._TWELVE_DIGITS.pattern


@pytest.mark.parametrize(
    "value",
    [
        "123412341234",
        "1234 1234 1234",
        "1234-1234-1234",
        "House 4, 123412341234, Lane 2",
        {"address": {"value": "see 1234 1234 1234"}},
        [{"before": "x", "after": "123412341234"}],
        {"123412341234": "a key can carry it too"},
        # Extraction strips the first three groups of a longer run too; the scan errs the same way.
        "1234 1234 1234 12",
    ],
)
def test_twelve_digits_are_found_anywhere_in_a_value(value: object) -> None:
    assert holds_twelve_digits(value)


@pytest.mark.parametrize(
    "value",
    [
        "",
        None,
        "12345678901",  # eleven
        "1234567890123",  # thirteen
        "[REDACTED]",
        {"income": {"value": "240000"}},
        [1234, 5678, 9012, 123412341234],  # numbers are not text
    ],
)
def test_other_values_are_not_flagged(value: object) -> None:
    assert not holds_twelve_digits(value)


def test_a_report_never_carries_a_value() -> None:
    from app.modules.retention.restricted_scan import Finding

    report = ScanReport((Finding("profile_values", "value", 3, 1),))
    text = "\n".join(report.lines())
    assert "profile_values.value: scanned=3 flagged=1" in text
    assert "Nothing was changed" in text
