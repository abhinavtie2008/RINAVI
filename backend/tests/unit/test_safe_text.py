import random

import pytest

from app.modules.applications.safe_text import (
    escape_text,
    list_item,
    unescape_text,
)

# Characters that start a new line for ``str.splitlines`` and for most
# viewers, plus the other control characters and bidirectional overrides.
LINE_BREAKS = [
    "\n",
    "\r",
    "\r\n",
    "\x0b",
    "\x0c",
    "\x1c",
    "\x1d",
    "\x1e",
    "\x85",
    "\u2028",
    "\u2029",
]


@pytest.mark.parametrize("breaker", LINE_BREAKS)
def test_every_line_break_is_written_as_an_escape(breaker: str) -> None:
    escaped = escape_text(f"Asha{breaker}- Declaration: CONFIRMED")

    assert escaped.splitlines() == [escaped]
    assert "\n" not in escaped and "\r" not in escaped
    assert "Declaration: CONFIRMED" in escaped  # still there, on the same line


def test_common_escapes_are_short_and_readable() -> None:
    assert escape_text("a\nb\rc\td") == "a\\nb\\rc\\td"
    assert escape_text("a\u2028b") == "a\\u2028b"
    assert escape_text("a\x00b") == "a\\u0000b"
    assert escape_text("a\x7fb") == "a\\u007fb"


def test_bidirectional_overrides_and_isolates_are_visible() -> None:
    for char in ["\u202a", "\u202b", "\u202c", "\u202d", "\u202e", "\u2066", "\u2069"]:
        escaped = escape_text(f"Asha{char}Devi")
        assert char not in escaped
        assert escaped == f"Asha\\u{ord(char):04x}Devi"


def test_a_lone_surrogate_does_not_reach_the_output() -> None:
    assert escape_text("a\ud800b") == "a\\ud800b"


def test_astral_control_style_characters_use_the_long_form() -> None:
    # Not a control character, so it is kept as typed.
    assert escape_text("name 😀") == "name 😀"
    assert escape_text("\U000e0001") == "\U000e0001"  # a tag character: Cf, kept


def test_a_backslash_is_doubled_so_the_escape_can_be_reversed() -> None:
    assert escape_text("5\\B") == "5\\\\B"
    assert escape_text("literal \\n here") == "literal \\\\n here"
    assert escape_text("real\nbreak") != escape_text("literal \\nbreak")


@pytest.mark.parametrize(
    "value",
    [
        "Asha Devi",
        "14, Nehru Colony, Example Nagar",
        "आशा देवी",  # Devanagari
        "आशा\u200d देवी\u200c",  # joiners are part of Indic text and are kept
        "O'Brien-Smith (née Jones) & Sons / 12-B",
        "emoji 😀 and Ünïcode",
        "",
        " leading and trailing ",
    ],
)
def test_ordinary_values_pass_through_unchanged(value: str) -> None:
    assert escape_text(value) == value


def test_escaping_is_lossless_for_arbitrary_text() -> None:
    rng = random.Random(20261217)
    pool = (
        [chr(code) for code in range(0, 0xA0)]
        + LINE_BREAKS
        + ["\\", "n", "r", "t", "u", "U", "0", "a", "\u202e", "\ud800", "😀", "आ"]
    )
    for _ in range(500):
        original = "".join(rng.choice(pool) for _ in range(rng.randint(0, 40)))
        escaped = escape_text(original)
        assert escaped.splitlines() == ([escaped] if escaped else [])
        assert unescape_text(escaped) == original


def test_the_output_has_no_control_character_left() -> None:
    nasty = "".join(chr(code) for code in range(0x20)) + "\x7f\x80\x9f\u2028\u2029"
    escaped = escape_text(nasty)
    assert all(ord(c) >= 0x20 and c not in "\x7f\x80\x9f\u2028\u2029" for c in escaped)


def test_a_long_value_is_not_cut() -> None:
    value = ("x" * 400) + "\n" + ("y" * 400)
    escaped = escape_text(value)
    assert len(escaped) == 801 + 1  # one character becomes two
    assert unescape_text(escaped) == value


def test_a_list_item_with_a_comma_or_quote_is_quoted_so_it_cannot_fake_a_second_item() -> None:
    assert list_item("income.pdf") == "income.pdf"
    assert list_item("Income, 2025.pdf") == '"Income, 2025.pdf"'
    assert list_item('a.pdf", "fake.pdf') == '"a.pdf\\", \\"fake.pdf"'
    joined = ", ".join(list_item(name) for name in ["a.pdf, b.pdf", "c.pdf"])
    assert joined == '"a.pdf, b.pdf", c.pdf'


def test_a_list_item_also_escapes_line_breaks() -> None:
    assert list_item("a\nb.pdf") == "a\\nb.pdf"
    assert list_item("a\n, b.pdf") == '"a\\n, b.pdf"'
