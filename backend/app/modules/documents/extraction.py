import re
import time
from dataclasses import dataclass
from datetime import date
from io import BytesIO

from pypdf import PdfReader

CONFIDENCE_HIGH = "high"
CONFIDENCE_LOW = "low"

# Classifications a processed document can hold. A checklist group may only
# name these: any other value matches no document at all.
CLASSIFICATIONS = ("income", "identity", "residence")
UNSUPPORTED = "unsupported"

FIELD_KEYS = (
    "full_name",
    "father_name",
    "date_of_birth",
    "gender",
    "address",
    "annual_income",
    "aadhaar_number",
)

_PATTERNS: dict[str, re.Pattern[str]] = {
    # "Name of Applicant" is how many certificates label the same field.
    "full_name": re.compile(
        r"^(?:(?:applicant\s+)?name|name\s+of\s+(?:the\s+)?applicant)\s*:\s*(?P<value>.+)$",
        re.IGNORECASE
    ),
    # Simple PDF fonts encode the ASCII apostrophe as quoteright, so the text
    # layer carries U+2019 (and word processors write it directly). Accepting
    # only ASCII silently dropped a required field on real documents.
    # The service packs bind "Father's / husband's name" to this key, so a
    # certificate that labels the field with the husband's name is the same value.
    # One literal on one line: scripts/check_demo_sync.mjs reads it as written.
    "father_name": re.compile(r"^(?:(?:father|husband)['\u2019\u2018`]?s?\s+name|name\s+of\s+(?:the\s+)?(?:father|husband))\s*:\s*(?P<value>.+)$", re.IGNORECASE),  # noqa: E501
    "date_of_birth": re.compile(
        r"^(?:date\s+of\s+birth|dob)\s*:\s*(?P<value>.+)$", re.IGNORECASE
    ),
    "gender": re.compile(r"^(?:gender|sex)\s*:\s*(?P<value>.+)$", re.IGNORECASE),
    "address": re.compile(
        r"^(?:(?:permanent|residential|present|current)\s+)?address\s*:\s*(?P<value>.+)$",
        re.IGNORECASE
    ),
    "annual_income": re.compile(
        r"^(?:annual\s+)?income\s*:\s*(?P<value>.+)$", re.IGNORECASE
    ),
    "aadhaar_number": re.compile(
        r"^aadhaa?r(?:\s+(?:number|no\.?))?\s*:\s*(?P<value>.+)$", re.IGNORECASE
    ),
}

# A rupee amount: optional Indian or western grouping, optional paise.
_AMOUNT = re.compile(r"\d[\d,]*(?:\.\d+)?")
# "1.20 lakh" is not rupees; scaling it by hand is safer than guessing.
_SCALE_WORD = re.compile(r"\b(?:lakhs?|lacs?|crores?|million|billion)\b", re.IGNORECASE)
# "12,000 per month" is not an annual figure; multiplying it by hand is safer
# than guessing, exactly like a scale word. Kept as three short patterns so the
# demo's sync check can read each one.
_PER_PERIOD = re.compile(
    r"\b(?:per|a|each|every)\s+(?:month|week|day|quarter|fortnight|hour)\b",
    re.IGNORECASE,
)
_PERIOD_ADVERB = re.compile(
    r"\b(?:monthly|weekly|daily|quarterly|fortnightly|fortnight|hourly"
    r"|bi-?weekly|bi-?monthly|half-?yearly|semi-?annual(?:ly)?)\b",
    re.IGNORECASE,
)
_PERIOD_SHORT = re.compile(
    r"\bp\.?\s?m\b|[/]\s*(?:month|mo|week|wk|day|fortnight|hour|hr|quarter|qtr)\b",
    re.IGNORECASE,
)
_PERIOD_PATTERNS = (_PER_PERIOD, _PERIOD_ADVERB, _PERIOD_SHORT)
# A figure that wrapped: "Income: Rs 12,000" then "per month" on the next line.
_PERIOD_UNIT_LINE = re.compile(
    r"^[/]?\s*(?:month|mo|week|wk|day|fortnight|hour|hr|quarter|qtr)\b", re.IGNORECASE
)
# Another currency is not rupees: "$5,000" or "USD 5000" must not pass as INR.
_FOREIGN_CURRENCY = re.compile(
    r"[$\u20ac\u00a3\u00a5]|\b(?:usd|eur|gbp|aed|sgd|cad|aud|jpy|dollars?|euros?|pounds?)\b",
    re.IGNORECASE,
)
# A minus sign in any of the shapes documents use: hyphen-minus, U+2212, the
# dashes U+2012 to U+2014, the small and full-width minus signs.
_LEADING_MINUS = re.compile(r"^[-\u2212\u2012\u2013\u2014\ufe63\uff0d]")
# The whole supported expression: an optional rupee marker, one amount, an
# optional "/-" and an optional "only" or "per annum" style ending. Anything
# else on the line is not something to accept silently.
_INR_EXPRESSION = re.compile(
    r"(?:(?:rs\.?|inr|\u20b9)\s*)?\d[\d,]*(?:\.\d+)?\s*(?:[/][-=])?\s*"
    r"(?:only|per\s+annum|p\.?\s?a\.?|annually|yearly|per\s+year|a\s+year)?\s*\.?",
    re.IGNORECASE,
)
# Currency prefixes precede the figure itself; strip them to inspect it.
_CURRENCY_PREFIX = re.compile(r"^\s*(?:rs\.?|inr|₹)\s*", re.IGNORECASE)
# A parenthesised amount is a loss ("(5,000)"), possibly with trailing text.
_PAREN_AMOUNT = re.compile(r"\([\d,]+(?:\.\d+)?\)")
# A twelve-digit run, contiguous or in the groups of four printed on the card,
# is shaped like an Aadhaar number, which RINAVI never stores (it is entered
# only at the portal). It is removed from every extracted value, not just the
# Aadhaar field: an address that wrapped onto the identifier line used to carry
# the whole number into the profile and the export.
_TWELVE_DIGITS = re.compile(r"(?<!\d)(?:\d{4}[ -]\d{4}[ -]\d{4}|\d{12})(?!\d)")
# A line that starts like an identifier label ends an address, with or without
# the colon that the field pattern needs.
_IDENTIFIER_LINE = re.compile(r"^(?:aadhaa?r|uid)\b", re.IGNORECASE)
# Same text as app.core.redaction.REDACTED; this module is loaded on its own by
# scripts/check_demo_sync.mjs, so it cannot import it. A test keeps them equal.
RESTRICTED_MARKER = "[REDACTED]"
_ISO_DATE = re.compile(r"(\d{4})-(\d{2})-(\d{2})")
_DAY_FIRST_DATE = re.compile(r"(\d{2})[/-](\d{2})[/-](\d{4})")


@dataclass(frozen=True)
class Candidate:
    field_key: str
    value: str
    confidence: str
    locator: str


def _iso_date_or_raw(
    value: str, year: str, month: str, day: str
) -> tuple[str, str]:
    # Shapes like 2000-02-31 parse as digits but not as a real day, so the
    # calendar itself decides: an impossible date stays raw and low confidence.
    try:
        parsed = date(int(year), int(month), int(day))
    except ValueError:
        return value, CONFIDENCE_LOW
    return parsed.isoformat(), CONFIDENCE_HIGH


def _normalize_date(raw: str) -> tuple[str, str]:
    value = raw.strip()
    iso = _ISO_DATE.fullmatch(value)
    if iso is not None:
        return _iso_date_or_raw(value, *iso.groups())
    day_first = _DAY_FIRST_DATE.fullmatch(value)
    if day_first is not None:
        day, month, year = day_first.groups()
        return _iso_date_or_raw(value, year, month, day)
    return value, CONFIDENCE_LOW


def _normalize_gender(raw: str) -> tuple[str, str]:
    value = raw.strip().lower()
    if value in {"male", "female", "other"}:
        return value, CONFIDENCE_HIGH
    return raw.strip(), CONFIDENCE_LOW


def _normalize_income(raw: str) -> tuple[str, str]:
    value = raw.strip()
    if (
        _SCALE_WORD.search(value)
        or _FOREIGN_CURRENCY.search(value)
        or any(p.search(value) for p in _PERIOD_PATTERNS)
    ):
        return value, CONFIDENCE_LOW
    rest = _CURRENCY_PREFIX.sub("", value, count=1).strip()
    if (
        (value.startswith("(") and value.endswith(")"))
        or _LEADING_MINUS.match(rest) is not None
        or _PAREN_AMOUNT.match(rest) is not None
    ):
        # Accounting negatives are losses, never income; keep them for review.
        # The range dash in "Rs 5,000-7,000" follows a digit, so it is not a sign.
        return value, CONFIDENCE_LOW
    amounts = _AMOUNT.findall(value)
    if not amounts:
        return value, CONFIDENCE_LOW
    if len(amounts) > 1:
        # "Rs 5,000-7,000" or "1,20,000 or 80,000": the line names more than one
        # figure, so taking the first as the income would be a guess.
        return value, CONFIDENCE_LOW
    if _INR_EXPRESSION.fullmatch(value) is None:
        # One figure, but with other words around it ("about 5000 per year"):
        # only the plain rupee shapes are accepted without a human look.
        return value, CONFIDENCE_LOW
    amount = amounts[0]
    # Keep rupees and drop paise: deleting every non-digit instead merged the
    # paise into the rupees ("120,000.00" became 12000000).
    rupees = amount.split(".", 1)[0].replace(",", "")
    if int(rupees) == 0:
        # A zero income is a claim to check, not a figure to accept silently:
        # it is as likely a blank or placeholder as a true statement.
        return value, CONFIDENCE_LOW
    return str(int(rupees)), CONFIDENCE_HIGH


def _normalize_aadhaar(raw: str) -> tuple[str, str]:
    digits = re.sub(r"\D", "", raw)
    if len(digits) == 12:
        return digits, CONFIDENCE_HIGH
    return raw.strip(), CONFIDENCE_LOW


def _normalize_plain(raw: str) -> tuple[str, str]:
    value = raw.strip()
    if value:
        return value, CONFIDENCE_HIGH
    return value, CONFIDENCE_LOW


_NORMALIZERS = {
    "full_name": _normalize_plain,
    "father_name": _normalize_plain,
    "date_of_birth": _normalize_date,
    "gender": _normalize_gender,
    "address": _normalize_plain,
    "annual_income": _normalize_income,
    "aadhaar_number": _normalize_aadhaar,
}


# Addresses wrap onto the next line on real documents. A continuation is a
# short unlabelled line that looks like address text (a comma or a digit) and
# stops at the first blank line, so a following paragraph is not swallowed.
_MAX_ADDRESS_CONTINUATIONS = 2
_MAX_CONTINUATION_CHARS = 100
_MAX_QUALIFIER_CHARS = 40


def _join_address_continuation(first: str, following: list[tuple[int, str]]) -> str:
    parts = [first]
    for _number, line in following:
        if (
            not line
            or ":" in line
            or len(line) > _MAX_CONTINUATION_CHARS
            or not (any("0" <= ch <= "9" for ch in line) or "," in line)
            or _IDENTIFIER_LINE.match(line) is not None
            or _TWELVE_DIGITS.search(line) is not None
        ):
            break
        parts.append(line)
        if len(parts) > _MAX_ADDRESS_CONTINUATIONS:
            break
    return " ".join(parts)


def _income_with_wrapped_qualifier(raw: str, following: list[tuple[int, str]]) -> str:
    """Append a period or currency qualifier that wrapped onto the next line.

    Only the very next line, only when it is short, unlabelled and clearly a
    qualifier: an ordinary line after the income (a sentence, another field)
    must not turn a plain figure into a low-confidence one.
    """
    if not following:
        return raw
    line = following[0][1]
    if not line or ":" in line or len(line) > _MAX_QUALIFIER_CHARS:
        return raw
    if (
        _PERIOD_UNIT_LINE.match(line) is not None
        or _SCALE_WORD.search(line) is not None
        or _FOREIGN_CURRENCY.search(line) is not None
        or any(p.search(line) for p in _PERIOD_PATTERNS)
    ):
        return f"{raw} {line}"
    return raw


def extract_candidates(text: str) -> list[Candidate]:
    candidates: list[Candidate] = []
    seen: set[str] = set()
    # Windows editors save "UTF-8 with BOM". U+FEFF is not whitespace, so left in
    # place it sat in front of the first label and silently dropped that field.
    text = text.removeprefix("\ufeff")
    # Collapse whitespace: PDF layout mode can pad words with multiple spaces.
    lines = [
        (number, " ".join(line.split()))
        for number, line in enumerate(text.splitlines(), start=1)
    ]
    for index, (line_number, stripped) in enumerate(lines):
        if not stripped:
            continue
        for field_key, pattern in _PATTERNS.items():
            if field_key in seen:
                continue
            match = pattern.match(stripped)
            if match is None:
                continue
            raw = match.group("value")
            if field_key == "address":
                raw = _join_address_continuation(raw, lines[index + 1 :])
            elif field_key == "annual_income":
                raw = _income_with_wrapped_qualifier(raw, lines[index + 1 :])
            value, confidence = _NORMALIZERS[field_key](raw)
            if field_key != "aadhaar_number":
                cleaned = _TWELVE_DIGITS.sub(RESTRICTED_MARKER, value)
                if cleaned != value:
                    # Something number-shaped was removed, so a person should
                    # look at what is left before it is trusted.
                    value, confidence = cleaned, CONFIDENCE_LOW
            candidates.append(
                Candidate(field_key, value, confidence, f"line {line_number}")
            )
            seen.add(field_key)
    return candidates


def classify(candidates: list[Candidate]) -> str:
    keys = {candidate.field_key for candidate in candidates}
    if "annual_income" in keys:
        return "income"
    if "aadhaar_number" in keys:
        return "identity"
    if "address" in keys:
        return "residence"
    return UNSUPPORTED


def extract_text_from_txt(data: bytes) -> str:
    return data.decode("utf-8")


# Bounds on how much of a PDF is read: a hostile document must not consume
# unbounded pages or memory.
PAGE_LIMIT = 100
TEXT_LIMIT_CHARS = 2 * 1024 * 1024
# Bounds how long it may take. The page and text limits cap the work done, not
# the wall-clock cost of a malformed or adversarial file. This deadline is
# checked between pages, so a slow document returns the text read so far plus a
# note rather than nothing.
#
# It is the soft half. pypdf cannot be interrupted mid-page, so one hostile page
# can outlast it. Decision D3 (2026-11-24) accepted that for the supervised
# synthetic pilot; it is superseded: the upload pipeline now runs this function
# in a child process (pdf_worker.py) that is killed at PARSE_TIMEOUT_SECONDS plus
# a grace period and capped in memory, with this deadline still inside the child
# so legitimate slow documents keep their partial text. The in-process path
# (RINAVI_PDF_PARSE_ISOLATED=false) keeps only this soft bound.
# tests/unit/test_pdf_parse_deadline.py pins the soft behaviour.
PARSE_TIMEOUT_SECONDS = 20.0


def extract_text_from_pdf(data: bytes) -> tuple[str, str | None]:
    """Extract text, stopping at the page, text or time limit.

    The returned note names the limit that stopped extraction
    (``page_limit_exceeded`` / ``text_limit_exceeded`` / ``parse_timeout``),
    or is None when the whole document fit within every limit.
    """
    reader = PdfReader(BytesIO(data))
    parts: list[str] = []
    total = 0
    deadline = time.monotonic() + PARSE_TIMEOUT_SECONDS
    for index, page in enumerate(reader.pages):
        if index == PAGE_LIMIT:
            return "\n".join(parts), "page_limit_exceeded"
        if time.monotonic() > deadline:
            return "\n".join(parts), "parse_timeout"
        # Layout mode keeps line structure, which the line-locator extraction
        # relies on.
        page_text = page.extract_text(extraction_mode="layout") or ""
        total += len(page_text)
        if total > TEXT_LIMIT_CHARS:
            return "\n".join(parts), "text_limit_exceeded"
        parts.append(page_text)
    return "\n".join(parts), None
