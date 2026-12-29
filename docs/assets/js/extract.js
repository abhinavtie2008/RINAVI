/* Deterministic field extraction, ported from backend/app/modules/documents/extraction.py.
   Rules, not AI: each field comes from a "Label: value" line, with a confidence and a line locator.
   Aadhaar numbers are recognised only to classify a document as identity proof; the number itself
   is dropped here and never stored, matching the repo's "Aadhaar stays on the portal" rule. */
(function () {
  "use strict";
  const R = (globalThis.RINAVI = globalThis.RINAVI || {});

  const PATTERNS = {
    full_name: /^(?:(?:applicant\s+)?name|name\s+of\s+(?:the\s+)?applicant)\s*:\s*(.+)$/i,
    father_name: /^(?:(?:father|husband)['’‘`]?s?\s+name|name\s+of\s+(?:the\s+)?(?:father|husband))\s*:\s*(.+)$/i,
    date_of_birth: /^(?:date\s+of\s+birth|dob)\s*:\s*(.+)$/i,
    gender: /^(?:gender|sex)\s*:\s*(.+)$/i,
    address: /^(?:(?:permanent|residential|present|current)\s+)?address\s*:\s*(.+)$/i,
    annual_income: /^(?:annual\s+)?income\s*:\s*(.+)$/i,
    aadhaar_number: /^aadhaa?r(?:\s+(?:number|no\.?))?\s*:\s*(.+)$/i,
  };

  const AMOUNT = /\d[\d,]*(?:\.\d+)?/;
  const SCALE_WORD = /\b(?:lakhs?|lacs?|crores?|million|billion)\b/i;
  const PER_PERIOD = /\b(?:per|a|each|every)\s+(?:month|week|day|quarter|fortnight|hour)\b/i;
  const PERIOD_ADVERB = /\b(?:monthly|weekly|daily|quarterly|fortnightly|fortnight|hourly|bi-?weekly|bi-?monthly|half-?yearly|semi-?annual(?:ly)?)\b/i;
  const PERIOD_SHORT = /\bp\.?\s?m\b|[/]\s*(?:month|mo|week|wk|day|fortnight|hour|hr|quarter|qtr)\b/i;
  // A figure that wrapped: "Income: Rs 12,000" then "per month" on the next line.
  const PERIOD_UNIT_LINE = /^[/]?\s*(?:month|mo|week|wk|day|fortnight|hour|hr|quarter|qtr)\b/i;
  // Another currency is not rupees: "$5,000" or "USD 5000" must not pass as INR.
  const FOREIGN_CURRENCY = /[$\u20ac\u00a3\u00a5]|\b(?:usd|eur|gbp|aed|sgd|cad|aud|jpy|dollars?|euros?|pounds?)\b/i;
  // A minus sign in any shape documents use: hyphen-minus, U+2212, U+2012 to U+2014, small and full-width.
  const LEADING_MINUS = /^[-\u2212\u2012\u2013\u2014\ufe63\uff0d]/;
  // The whole supported expression: optional rupee marker, one amount, optional "/-", optional "only"/"per annum".
  const INR_EXPRESSION = /^(?:(?:rs\.?|inr|\u20b9)\s*)?\d[\d,]*(?:\.\d+)?\s*(?:[/][-=])?\s*(?:only|per\s+annum|p\.?\s?a\.?|annually|yearly|per\s+year|a\s+year)?\s*\.?$/i;
  const CURRENCY_PREFIX = /^\s*(?:rs\.?|inr|₹)\s*/i;
  const PAREN_AMOUNT = /^\([\d,]+(?:\.\d+)?\)/;
  // Twelve digits, contiguous or in groups of four, look like an Aadhaar number, which is never kept.
  const TWELVE_DIGITS = /(?<!\d)(?:\d{4}[ -]\d{4}[ -]\d{4}|\d{12})(?!\d)/;
  // A line that starts like an identifier label ends an address, with or without a colon.
  const IDENTIFIER_LINE = /^(?:aadhaa?r|uid)\b/i;
  const RESTRICTED_MARKER = "[REDACTED]";
  const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
  const DAY_FIRST_DATE = /^(\d{2})[/-](\d{2})[/-](\d{4})$/;

  // Python's \d matches the decimal digits of every script and int() reads them, so the backend
  // takes "\u0967\u0968\u0966" (Devanagari) as 120 and a JS \d would not. Mirror that for the scripts
  // Indian documents use (plus Arabic-Indic and full-width): the value is mapped to ASCII digits
  // for matching and arithmetic, and the raw text is still what a low-confidence result returns.
  const DIGIT_ZEROS = [0x0660, 0x06f0, 0x0966, 0x09e6, 0x0a66, 0x0ae6, 0x0b66, 0x0be6, 0x0c66, 0x0ce6, 0x0d66, 0xff10];
  const NON_ASCII_DIGIT = new RegExp(
    `[${DIGIT_ZEROS.map((z) => `\\u${z.toString(16).padStart(4, "0")}-\\u${(z + 9).toString(16).padStart(4, "0")}`).join("")}]`,
    "g",
  );
  function asciiDigits(text) {
    return text.replace(NON_ASCII_DIGIT, (ch) => {
      const code = ch.charCodeAt(0);
      return String(code - DIGIT_ZEROS.find((z) => code >= z && code <= z + 9));
    });
  }

  // Replace every twelve-digit run in `value` with the marker. Matching runs on the ASCII form
  // (the mapping is one character to one character, so positions line up with the original).
  function scrubRestricted(value) {
    const ascii = asciiDigits(value);
    const re = new RegExp(TWELVE_DIGITS.source, "g");
    let out = "";
    let last = 0;
    for (const m of ascii.matchAll(re)) {
      out += value.slice(last, m.index) + RESTRICTED_MARKER;
      last = m.index + m[0].length;
    }
    return out + value.slice(last);
  }

  function isoOrRaw(value, y, m, d) {
    const year = Number(y), month = Number(m), day = Number(d);
    // setUTCFullYear keeps years 1 to 99 as written; Date.UTC would read them as 19xx.
    const dt = new Date(0);
    dt.setUTCFullYear(year, month - 1, day);
    if (year < 1 || dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) {
      return [value, "low"];
    }
    return [`${y}-${m}-${d}`, "high"];
  }

  function normDate(raw) {
    const value = raw.trim();
    const digits = asciiDigits(value);
    let m = ISO_DATE.exec(digits);
    if (m) return isoOrRaw(value, m[1], m[2], m[3]);
    m = DAY_FIRST_DATE.exec(digits);
    if (m) return isoOrRaw(value, m[3], m[2], m[1]);
    return [value, "low"];
  }

  function normGender(raw) {
    const value = raw.trim().toLowerCase();
    return ["male", "female", "other"].includes(value) ? [value, "high"] : [raw.trim(), "low"];
  }

  function normIncome(raw) {
    const original = raw.trim();
    const value = asciiDigits(original); // matched and computed on ASCII digits; `original` is what a low result keeps
    if (SCALE_WORD.test(value) || FOREIGN_CURRENCY.test(value) || [PER_PERIOD, PERIOD_ADVERB, PERIOD_SHORT].some((re) => re.test(value))) {
      return [original, "low"]; // a monthly or daily figure is not the annual income
    }
    const rest = value.replace(CURRENCY_PREFIX, "").trim();
    if ((value.startsWith("(") && value.endsWith(")")) || LEADING_MINUS.test(rest) || PAREN_AMOUNT.test(rest)) {
      return [original, "low"]; // accounting negatives are losses, never income
    }
    const amounts = value.match(new RegExp(AMOUNT.source, "g")) || [];
    if (amounts.length !== 1) return [original, "low"]; // none, or a range / several figures: a guess
    if (!INR_EXPRESSION.test(value)) return [original, "low"]; // one figure with other words around it: not accepted silently
    const rupees = amounts[0].split(".")[0].replace(/,/g, "").replace(/^0+(?=\d)/, "");
    if (Number(rupees) === 0) return [original, "low"]; // zero income: a claim to check, not a figure to accept
    return [rupees, "high"];
  }

  function normPlain(raw) {
    const value = raw.trim();
    return value ? [value, "high"] : [value, "low"];
  }

  const NORMALIZERS = {
    full_name: normPlain,
    father_name: normPlain,
    date_of_birth: normDate,
    gender: normGender,
    address: normPlain,
    annual_income: normIncome,
    aadhaar_number: () => ["", "high"],
  };

  // Addresses wrap onto the next line. Mirrors _join_address_continuation: up to two short,
  // unlabelled lines with a comma or an ASCII digit, stopping at a blank or labelled line.
  const MAX_ADDRESS_CONTINUATIONS = 2;
  const MAX_CONTINUATION_CHARS = 100;
  function joinAddress(first, following) {
    const parts = [first];
    for (const line of following) {
      if (!line || line.includes(":") || line.length > MAX_CONTINUATION_CHARS || !(/[0-9]/.test(line) || line.includes(","))) break;
      if (IDENTIFIER_LINE.test(line) || TWELVE_DIGITS.test(asciiDigits(line))) break;
      parts.push(line);
      if (parts.length > MAX_ADDRESS_CONTINUATIONS) break;
    }
    return parts.join(" ");
  }

  // Mirrors _income_with_wrapped_qualifier: only the very next line, short, unlabelled and clearly a qualifier.
  const MAX_QUALIFIER_CHARS = 40;
  function incomeWithWrappedQualifier(raw, following) {
    const line = following[0];
    if (!line || line.includes(":") || line.length > MAX_QUALIFIER_CHARS) return raw;
    const qualifier =
      PERIOD_UNIT_LINE.test(line) || SCALE_WORD.test(line) || FOREIGN_CURRENCY.test(line) ||
      [PER_PERIOD, PERIOD_ADVERB, PERIOD_SHORT].some((re) => re.test(line));
    return qualifier ? `${raw} ${line}` : raw;
  }

  function classify(keys) {
    if (keys.has("annual_income")) return "income";
    if (keys.has("aadhaar_number")) return "identity";
    if (keys.has("address")) return "residence";
    return "unsupported";
  }

  /** Returns {fields, classification, lines}. fields exclude Aadhaar. */
  function extract(text) {
    const fields = [];
    const seen = new Set();
    // A leading byte-order mark is not whitespace and would hide the first label.
    const lines = String(text).replace(/^\uFEFF/, "").split(/\r?\n/);
    const normalized = lines.map((line) => line.split(/\s+/).filter(Boolean).join(" "));
    lines.forEach((_line, index) => {
      const stripped = normalized[index];
      if (!stripped) return;
      for (const key of Object.keys(PATTERNS)) {
        if (seen.has(key)) continue;
        const match = PATTERNS[key].exec(stripped);
        if (!match) continue;
        let raw = match[1];
        if (key === "address") raw = joinAddress(raw, normalized.slice(index + 1));
        else if (key === "annual_income") raw = incomeWithWrappedQualifier(raw, normalized.slice(index + 1));
        let [value, confidence] = NORMALIZERS[key](raw);
        seen.add(key);
        if (key !== "aadhaar_number") {
          const cleaned = scrubRestricted(value);
          if (cleaned !== value) {
            // Something number-shaped was removed, so a person should look at what is left.
            value = cleaned;
            confidence = "low";
          }
          fields.push({ field_key: key, value, confidence, locator: `line ${index + 1}` });
        }
        break;
      }
    });
    return { fields, classification: classify(seen), lines: lines.length };
  }

  // The rule tables are exposed so scripts/check_demo_sync.mjs can compare them with
  // backend/app/modules/documents/extraction.py. Keep them in step with that file.
  extract.rules = { PATTERNS, AMOUNT, SCALE_WORD, PER_PERIOD, PERIOD_ADVERB, PERIOD_SHORT, PERIOD_UNIT_LINE, FOREIGN_CURRENCY, LEADING_MINUS, INR_EXPRESSION, CURRENCY_PREFIX, PAREN_AMOUNT, ISO_DATE, DAY_FIRST_DATE, TWELVE_DIGITS, IDENTIFIER_LINE };

  /** Text safe to keep: Aadhaar-labelled lines lose their number, and so does any other twelve-digit run. */
  function scrubStoredText(text) {
    const labelled = /^([ \t]*(?:aadhaa?r|uid)(?:[ \t]+(?:number|nos?\.?))?[ \t]*:?[ \t]*)(.*)$/gim;
    const kept = String(text).replace(labelled, (line, label, rest) =>
      /\d/.test(asciiDigits(rest)) ? `${label}[not kept by RINAVI]` : line);
    return scrubRestricted(kept);
  }

  R.extract = extract;
  R.scrubStoredText = scrubStoredText;
})();
