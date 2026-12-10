import pytest

from app.modules.documents import extraction
from app.modules.documents.extraction import (
    Candidate,
    classify,
    extract_candidates,
    extract_text_from_pdf,
    extract_text_from_txt,
)
from tests.factories import make_multipage_pdf, make_text_pdf

INCOME_TEXT = (
    "GOVERNMENT OF EXAMPLE STATE\n"
    "Income Certificate\n"
    "\n"
    "Applicant Name: Asha Devi\n"
    "Father's Name: Rajesh Devi\n"
    "Date of Birth: 12/03/1994\n"
    "Gender: Female\n"
    "Address: 14, Nehru Colony, Example Nagar\n"
    "Annual Income: Rs. 1,20,000\n"
    "Aadhaar: 1234 5678 9012\n"
)


def test_extracts_all_fields_with_high_confidence() -> None:
    candidates = extract_candidates(INCOME_TEXT)
    by_key = {c.field_key: c for c in candidates}

    assert set(by_key) == {
        "full_name",
        "father_name",
        "date_of_birth",
        "gender",
        "address",
        "annual_income",
        "aadhaar_number",
    }
    assert by_key["full_name"].value == "Asha Devi"
    assert by_key["father_name"].value == "Rajesh Devi"
    assert by_key["date_of_birth"].value == "1994-03-12"
    assert by_key["gender"].value == "female"
    assert by_key["annual_income"].value == "120000"
    assert by_key["aadhaar_number"].value == "123456789012"
    assert {c.confidence for c in candidates} == {"high"}
    assert by_key["full_name"].locator == "line 4"


@pytest.mark.parametrize("apostrophe", ["'", "\u2019", "\u2018", "`"])
def test_father_name_accepts_typographic_apostrophes(apostrophe: str) -> None:
    # A simple PDF font encodes the ASCII apostrophe as quoteright, so text
    # extracted from a PDF arrives as U+2019, and word processors write that
    # form directly. The ASCII-only pattern silently dropped a required field.
    candidates = extract_candidates(f"Father{apostrophe}s Name: Rajesh Devi\n")

    by_key = {c.field_key: c for c in candidates}
    assert by_key["father_name"].value == "Rajesh Devi"
    assert by_key["father_name"].confidence == "high"


def test_father_name_survives_the_pdf_text_layer() -> None:
    # The regression path: the value only disappears after PDF decoding, so
    # the plain-text test above cannot catch it on its own.
    pdf = make_text_pdf(["Father's Name: Rajesh Devi"])

    text, note = extract_text_from_pdf(pdf)

    assert note is None
    by_key = {c.field_key: c for c in extract_candidates(text)}
    assert by_key["father_name"].value == "Rajesh Devi"


def test_unnormalizable_values_are_low_confidence() -> None:
    text = (
        "Date of Birth: sometime in 1994\n"
        "Gender: Prefer not to say\n"
        "Annual Income: not available\n"
        "Aadhaar: 12345\n"
    )

    candidates = extract_candidates(text)

    assert len(candidates) == 4
    assert {c.confidence for c in candidates} == {"low"}
    by_key = {c.field_key: c for c in candidates}
    assert by_key["date_of_birth"].value == "sometime in 1994"
    assert by_key["aadhaar_number"].value == "12345"


def test_unlabeled_text_yields_no_candidates() -> None:
    assert extract_candidates("Hello world\nNothing to see here.\n") == []


def test_classification_uses_present_fields() -> None:
    income = [Candidate("annual_income", "120000", "high", "line 1")]
    identity = [Candidate("aadhaar_number", "123456789012", "high", "line 1")]
    assert classify(income) == "income"
    assert classify(identity) == "identity"
    assert classify([]) == "unsupported"


def test_pdf_text_layer_is_extracted() -> None:
    pdf_bytes = make_text_pdf(
        ["Applicant Name: Asha Devi", "Annual Income: Rs. 1,20,000"]
    )

    text, note = extract_text_from_pdf(pdf_bytes)

    assert note is None
    assert "Asha Devi" in text
    fields = {c.field_key: c.value for c in extract_candidates(text)}
    assert fields.get("full_name") == "Asha Devi"
    assert fields.get("annual_income") == "120000"


def test_pdf_over_page_limit_is_flagged_and_truncated() -> None:
    pdf_bytes = make_multipage_pdf(
        [["Page 1 line"]] * 100 + [["Applicant Name: Over the limit"]]
    )

    text, note = extract_text_from_pdf(pdf_bytes)

    assert note == "page_limit_exceeded"
    assert "Page 1 line" in text
    assert "Over the limit" not in text


def test_pdf_over_text_limit_is_flagged_and_truncated(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # The production limit is 2 MB; a small one exercises the same stopping
    # logic without generating a 2 MB document in the test.
    monkeypatch.setattr(extraction, "TEXT_LIMIT_CHARS", 64, raising=False)
    pdf_bytes = make_multipage_pdf(
        [
            ["Page 1 line that is long enough"],
            ["Page 2 line that is long enough"],
            ["Page 3 line that is long enough"],
        ]
    )

    text, note = extract_text_from_pdf(pdf_bytes)

    assert note == "text_limit_exceeded"
    assert "Page 1 line" in text
    assert "Page 3 line" not in text


def test_pdf_within_limits_is_fully_extracted() -> None:
    pdf_bytes = make_multipage_pdf(
        [["Applicant Name: Asha Devi"], ["Annual Income: Rs. 1,20,000"]]
    )

    text, note = extract_text_from_pdf(pdf_bytes)

    assert note is None
    assert "Asha Devi" in text
    assert "1,20,000" in text


def test_txt_text_is_decoded_as_utf8() -> None:
    assert extract_text_from_txt(b"Name: Asha Devi\n") == "Name: Asha Devi\n"


def test_leading_byte_order_mark_does_not_hide_the_first_field() -> None:
    # Notepad's "UTF-8 with BOM": U+FEFF is not whitespace, so it used to sit in
    # front of the first label and the first field was silently dropped.
    text = extract_text_from_txt(b"\xef\xbb\xbfName: Asha Devi\nIncome: 120000\n")

    candidates = extract_candidates(text)

    assert [(c.field_key, c.value, c.locator) for c in candidates] == [
        ("full_name", "Asha Devi", "line 1"),
        ("annual_income", "120000", "line 2"),
    ]


def test_common_label_variants_are_recognised() -> None:
    text = (
        "Name of Applicant: Asha Devi\n"
        "Name of Father: Ram Lal\n"
        "Sex: Female\n"
        "Permanent Address: 14 Sample Lane, Delhi\n"
        "Aadhaar No: 1234 5678 9012\n"
    )

    found = {c.field_key: (c.value, c.confidence) for c in extract_candidates(text)}

    assert found == {
        "full_name": ("Asha Devi", "high"),
        "father_name": ("Ram Lal", "high"),
        "gender": ("female", "high"),
        "address": ("14 Sample Lane, Delhi", "high"),
        "aadhaar_number": ("123456789012", "high"),
    }


def test_label_variants_do_not_loosen_the_existing_patterns() -> None:
    # Prose that merely contains a label word must still not match.
    for line in (
        "Name of the scheme: PM Yojana",
        "Sex ratio: 940",
        "Address of the office: Delhi",
        "Aadhaar Nos: 1",
        "Not a Name: Asha",
    ):
        assert extract_candidates(line + "\n") == [], line


def test_income_with_paise_keeps_rupees_only() -> None:
    # Stripping every non-digit turned "120,000.00" into twelve million rupees.
    candidates = extract_candidates("Annual Income: Rs 120,000.00\n")

    assert [(c.value, c.confidence) for c in candidates] == [("120000", "high")]


def test_income_with_indian_grouping_keeps_rupees_only() -> None:
    candidates = extract_candidates("Annual Income: Rs. 1,20,000.75\n")

    assert [(c.value, c.confidence) for c in candidates] == [("120000", "high")]


def test_income_with_a_scale_word_stays_raw_and_low_confidence() -> None:
    # A lakh amount must never pass as a bare rupee figure.
    candidates = extract_candidates("Annual Income: Rs. 1.20 lakh\n")

    assert [(c.value, c.confidence) for c in candidates] == [("Rs. 1.20 lakh", "low")]


def test_negative_income_stays_raw_and_low_confidence() -> None:
    # Accounting negatives must never become a positive high-confidence income.
    for raw in ("(5,000)", "-5000"):
        candidates = extract_candidates(f"Annual Income: {raw}\n")

        assert [(c.value, c.confidence) for c in candidates] == [(raw, "low")], raw


def test_prefix_negative_income_stays_raw_and_low_confidence() -> None:
    # Currency prefixes and trailing text must not hide an accounting negative.
    for raw in ("Rs -5,000", "INR -5000", "Rs. (5,000)", "(5,000) approx"):
        candidates = extract_candidates(f"Annual Income: {raw}\n")

        assert [(c.value, c.confidence) for c in candidates] == [(raw, "low")], raw


def test_income_range_is_low_confidence_and_not_a_negative() -> None:
    # The dash between two figures separates a range, not a negative sign, and
    # a range has no single income: the first figure must not pass as certain.
    candidates = extract_candidates("Annual Income: Rs 5,000-7,000\n")

    assert [(c.value, c.confidence) for c in candidates] == [("Rs 5,000-7,000", "low")]


def test_income_with_several_amounts_is_low_confidence() -> None:
    for raw in ("1,20,000 or 80,000", "Rs 5,000 to 7,000", "Rs 1,20,000 (FY 2023-24)"):
        candidates = extract_candidates(f"Annual Income: {raw}\n")

        assert [(c.value, c.confidence) for c in candidates] == [(raw, "low")], raw


def test_decimal_digits_of_other_scripts_normalise_like_ascii() -> None:
    # \\d and int() read every script's decimal digits, so Devanagari figures on a
    # Hindi-numeral certificate normalise exactly like ASCII ones. The demo's JS
    # port mirrors this and scripts/check_demo_sync.mjs runs both on the same lines.
    text = (
        "Annual Income: \u20b9 \u0967,\u0968\u0966,\u0966\u0966\u0966\n"
        "Date of Birth: \u0966\u0967/\u0966\u0967/\u0967\u096f\u096f\u0966\n"
    )

    found = {c.field_key: (c.value, c.confidence) for c in extract_candidates(text)}

    assert found == {
        "annual_income": ("120000", "high"),
        "date_of_birth": ("1990-01-01", "high"),
    }


def test_other_script_digits_keep_the_same_rules_as_ascii() -> None:
    # An impossible date, a range and a zero are as low confidence in Devanagari as in ASCII,
    # and the raw text is what is kept for review.
    for field, raw in (
        ("date_of_birth", "\u0969\u0967/\u0966\u0968/\u0968\u0966\u0966\u0966"),
        (
            "annual_income",
            "\u0967,\u0968\u0966,\u0966\u0966\u0966 or \u096e\u0966,\u0966\u0966\u0966",
        ),
        ("annual_income", "\u0966"),
    ):
        label = "Date of Birth" if field == "date_of_birth" else "Annual Income"
        candidates = extract_candidates(f"{label}: {raw}\n")

        assert [(c.value, c.confidence) for c in candidates] == [(raw, "low")], raw


def test_zero_income_is_low_confidence() -> None:
    # "0" parses as digits but is as likely a blank or placeholder as a true
    # statement, so it must go to the participant instead of passing as certain.
    for raw in ("0", "Rs 0", "0.00", "000"):
        candidates = extract_candidates(f"Annual Income: {raw}\n")

        assert [(c.value, c.confidence) for c in candidates] == [(raw, "low")], raw


def test_small_positive_income_is_still_high_confidence() -> None:
    candidates = extract_candidates("Annual Income: Rs 1\n")

    assert [(c.value, c.confidence) for c in candidates] == [("1", "high")]


def test_currency_prefixed_positive_income_still_normalises() -> None:
    candidates = extract_candidates("Annual Income: INR 5,000\n")

    assert [(c.value, c.confidence) for c in candidates] == [("5000", "high")]


def test_impossible_calendar_dates_are_low_confidence() -> None:
    for raw in ("31/02/2000", "2023-02-30", "12/13/2024", "00/01/2000", "2000-00-10"):
        candidates = extract_candidates(f"Date of Birth: {raw}\n")

        assert [(c.value, c.confidence) for c in candidates] == [(raw, "low")], raw


def test_address_only_document_is_residence() -> None:
    # Delhi's residence-proof checklist group needs a classification to point
    # at; without one, an address-only document fell through to unsupported.
    candidates = extract_candidates("Address: 14, Nehru Colony, Example Nagar\n")

    assert classify(candidates) == "residence"


def test_valid_dates_stay_high_confidence() -> None:
    for raw, expected in (
        ("29/02/2024", "2024-02-29"),
        ("1994-03-12", "1994-03-12"),
        ("31/12/1999", "1999-12-31"),
    ):
        candidates = extract_candidates(f"Date of Birth: {raw}\n")

        assert [(c.value, c.confidence) for c in candidates] == [(expected, "high")], raw


def test_income_stated_per_period_is_low_confidence_not_annual() -> None:
    # A monthly figure must never pass as the annual income a certificate needs.
    for raw in (
        "12,000 per month",
        "Rs 12000 p.m.",
        "Rs. 12,000/month",
        "INR 1000 monthly",
        "Rs 500 per day",
    ):
        candidates = extract_candidates(f"Annual Income: {raw}\n")

        assert [(c.value, c.confidence) for c in candidates] == [(raw, "low")], raw


def test_income_per_annum_still_normalises() -> None:
    candidates = extract_candidates("Annual Income: Rs 1,20,000 per annum\n")

    assert [(c.value, c.confidence) for c in candidates] == [("120000", "high")]


def _income(raw: str) -> list[tuple[str, str]]:
    found = extract_candidates(f"Annual Income: {raw}\n")
    return [(c.value, c.confidence) for c in found]


def test_income_with_a_unicode_minus_or_dash_is_low_confidence() -> None:
    # U+2212 and the other dashes are minus signs on real documents; only the
    # ASCII hyphen used to be recognised, so "\u22125,000" became 5000 and high.
    for raw in (
        "\u22125,000",
        "Rs \u22125,000",
        "\u20135000",
        "Rs \u20145,000",
        "\uff0d5000",
        "\ufe635000",
    ):
        assert _income(raw) == [(raw, "low")], raw


def test_income_in_another_currency_is_low_confidence() -> None:
    for raw in ("$5,000", "USD 5000", "Rs 5,000 USD", "\u20ac5000", "\u00a35000", "5000 dollars"):
        assert _income(raw) == [(raw, "low")], raw


def test_income_in_other_periods_is_low_confidence() -> None:
    for raw in (
        "Rs 6,000 fortnightly",
        "Rs 6,000 per fortnight",
        "Rs 6,000 biweekly",
        "Rs 6,000 bi-weekly",
        "Rs 100 hourly",
        "Rs 6,000 / week",
        "Rs 6,000/hr",
        "Rs 6,000 a month",
        "Rs 6,000 every month",
        "Rs 6,000 half-yearly",
    ):
        assert _income(raw) == [(raw, "low")], raw


def test_income_with_other_words_around_the_figure_is_low_confidence() -> None:
    # One amount is not enough: the whole expression has to be a plain rupee
    # figure, optionally "/-", "only" or "per annum".
    for raw in ("about 5000 per year", "Rs 120000 (approx)", "Rs 120000 net", "5000 rupees"):
        assert _income(raw) == [(raw, "low")], raw


def test_plain_annual_rupee_expressions_still_normalise() -> None:
    for raw in (
        "Rs 1,20,000/-",
        "Rs. 1,20,000 only",
        "Rs 1,20,000 annually",
        "INR 120000 p.a.",
        "120000 per year",
        "Rs 1,20,000.",
        "Rs 1,20,000 per annum",
    ):
        assert _income(raw) == [("120000", "high")], raw


def test_income_qualifier_wrapped_onto_the_next_line_is_seen() -> None:
    for text, expected in (
        ("Income: Rs 12,000\nper month\n", "Rs 12,000 per month"),
        ("Income: Rs 12,000 /\nmonth\n", "Rs 12,000 / month"),
        ("Income: Rs 12,000\nfortnightly\n", "Rs 12,000 fortnightly"),
        ("Income: Rs 1,20,000\nlakh\n", "Rs 1,20,000 lakh"),
        ("Income: 5000\nUSD\n", "5000 USD"),
    ):
        found = extract_candidates(text)

        assert [(c.value, c.confidence) for c in found] == [(expected, "low")], text


def test_income_wrap_look_ahead_is_bounded() -> None:
    # Only the very next line, only a short unlabelled qualifier: a sentence, a
    # following field, a blank line before the qualifier or a long line must not
    # change a plain figure.
    for text in (
        "Income: Rs 1,20,000\nIssued by the Tehsildar\n",
        "Income: Rs 1,20,000\nAddress: 5 Lane\n",
        "Income: Rs 1,20,000\n\nper month\n",
        "Income: Rs 1,20,000\n" + "per month " * 8 + "\n",
        "Income: Rs 1,20,000\nOther: per month\n",
    ):
        income = next(c for c in extract_candidates(text) if c.field_key == "annual_income")

        assert (income.value, income.confidence) == ("120000", "high"), text


def test_wrapped_address_keeps_its_continuation_lines() -> None:
    text = (
        "Address: House 12, Gali 4, Block B\n"
        "Sector 7, Rohini, New Delhi 110085\n"
        "Annual Income: Rs 1,20,000\n"
    )

    by_key = {c.field_key: c for c in extract_candidates(text)}

    assert by_key["address"].value == (
        "House 12, Gali 4, Block B Sector 7, Rohini, New Delhi 110085"
    )
    assert by_key["address"].locator == "line 1"
    assert by_key["annual_income"].value == "120000"


def test_address_does_not_swallow_labelled_or_prose_lines() -> None:
    text = (
        "Address: 14, Nehru Colony\n"
        "Gender: Female\n"
        "Address-like prose without digits or commas\n"
    )

    by_key = {c.field_key: c for c in extract_candidates(text)}

    assert by_key["address"].value == "14, Nehru Colony"
    assert by_key["gender"].value == "female"


def test_address_stops_at_a_blank_line_and_at_two_continuations() -> None:
    text = "Address: 1 A Road\n2 B Road\n3 C Road\n4 D Road\n\n5 E Road\n"

    by_key = {c.field_key: c for c in extract_candidates(text)}

    assert by_key["address"].value == "1 A Road 2 B Road 3 C Road"


@pytest.mark.parametrize(
    "label",
    ["Husband's Name", "Husband\u2019s name", "Husband Name"],
)
def test_husband_label_fills_the_father_or_husband_name(label: str) -> None:
    # The Delhi pack asks for "Father's / husband's name" from this one value.
    candidates = extract_candidates(f"{label}: Ravi Kumar\n")

    assert [(c.field_key, c.value, c.confidence) for c in candidates] == [
        ("father_name", "Ravi Kumar", "high")
    ]


def _values(text: str) -> dict[str, tuple[str, str]]:
    return {c.field_key: (c.value, c.confidence) for c in extract_candidates(text)}


@pytest.mark.parametrize(
    "identifier_line",
    [
        "Aadhaar 1234 5678 9012",
        "Aadhaar: 1234 5678 9012",
        "Aadhar No 1234 5678 9012",
        "UID 1234 5678 9012",
        "123456789012",
        "1234-5678-9012",
        "१२३४ ५६७८ ९०१२",
    ],
)
def test_an_identifier_line_never_joins_the_address(identifier_line: str) -> None:
    values = _values(f"Address: 14 Synthetic Colony\n{identifier_line}\n")

    assert values["address"] == ("14 Synthetic Colony", "high")


def test_an_address_still_wraps_onto_ordinary_continuation_lines() -> None:
    values = _values("Address: 14 Synthetic Colony\nBlock 4, 110085 Delhi\n")

    assert values["address"] == ("14 Synthetic Colony Block 4, 110085 Delhi", "high")


def test_the_line_after_an_identifier_line_is_not_swept_in_either() -> None:
    values = _values("Address: 12 Lane\nAadhaar 1234 5678 9012\n7 Next Road\n")

    assert values["address"] == ("12 Lane", "high")


@pytest.mark.parametrize(
    "text",
    [
        "Address: 14 Synthetic Colony 1234 5678 9012\n",
        "Address: 14 Synthetic Colony 123456789012\n",
        "Address: 14 Synthetic Colony 1234-5678-9012\n",
    ],
)
def test_a_twelve_digit_number_inside_a_value_is_removed_and_flagged(text: str) -> None:
    value, confidence = _values(text)["address"]

    assert "1234" not in value and "5678" not in value and "9012" not in value
    assert extraction.RESTRICTED_MARKER in value
    assert confidence == "low"


def test_no_extracted_value_carries_a_restricted_number() -> None:
    text = (
        "Name: 123456789012\nAddress: 1 Road 1234 5678 9012\n"
        "Annual Income: 123456789012\nGender: 1234 5678 9012\n"
    )

    found = _values(text)
    assert set(found) == {"full_name", "address", "annual_income", "gender"}
    for value, confidence in found.values():
        assert extraction.RESTRICTED_MARKER in value
        assert "5678" not in value and "123456789012" not in value
        assert confidence == "low"


def test_ordinary_numbers_are_left_alone() -> None:
    # A PIN code, a ten-digit phone and an eleven-digit run are not twelve digits.
    values = _values("Address: 5 Road 110085 phone 9876543210 ref 12345678901\n")

    assert values["address"] == ("5 Road 110085 phone 9876543210 ref 12345678901", "high")


def test_the_marker_matches_the_log_redaction_marker() -> None:
    # extraction.py cannot import it (the demo sync script loads it standalone).
    from app.core.redaction import REDACTED

    assert extraction.RESTRICTED_MARKER == REDACTED
