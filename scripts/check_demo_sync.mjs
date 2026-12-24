#!/usr/bin/env node
// Keeps the static GitHub Pages demo (docs/assets/js) in step with the code it copies.
//
//   1. catalog/services/**   -> docs/assets/js/pack.js    service and pack data must match exactly
//   2. extraction.py regexes -> docs/assets/js/extract.js  rule text must match
//   3. extraction behaviour  -> both implementations run the same fixtures; results must match
//   4. docs/assets/js/core.js -> the five promises the trust page makes (D8), asserted below
//   5. docs/assets/js/pages.js, ui.js -> visitor-supplied text is escaped in the HTML (check_demo_escaping.mjs)
//   6. docs/assets/js/core.js -> blocked storage is reported, impossible dates are refused (check_demo_storage.mjs)
//   7. docs/assets/js/*, docs/*.html -> an image is never shown as readable, and no wording promises image reading (check_demo_documents.mjs)
//
// Usage (from anywhere): node scripts/check_demo_sync.mjs
// Needs Python 3.10+ for step 3 (PYTHON=... to choose one). It stubs pypdf, so no install is needed.
//
// Guarded: the five promises. Not guarded: everything else. The demo is an illustration,
// not a twin, and D8 scopes this guard to exactly what the trust page tells a reader.

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { runDocumentChecks } from "./check_demo_documents.mjs";
import { runEscapingChecks } from "./check_demo_escaping.mjs";
import { runStorageChecks } from "./check_demo_storage.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXTRACTION_PY = path.join(root, "backend/app/modules/documents/extraction.py");
const failures = [];

function check(name, fn) {
  try {
    fn();
    console.log(`ok   ${name}`);
  } catch (error) {
    failures.push(name);
    console.log(`FAIL ${name}\n${String(error.message).split("\n").map((l) => "     " + l).join("\n")}`);
  }
}

const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));
// Objects built inside a vm context have another realm's prototypes; a JSON round trip makes
// them comparable with assert.deepStrictEqual.
const plain = (value) => JSON.parse(JSON.stringify(value));

// Load the demo scripts the way the browser does: plain scripts that fill globalThis.RINAVI.
// An in-memory localStorage stands in for the browser's: the data layer reports blocked storage
// as an error, so it needs one to run (check_demo_storage.mjs covers the blocked case itself).
const memoryStorage = (() => {
  const items = {};
  return { getItem: (k) => items[k] ?? null, setItem: (k, v) => { items[k] = String(v); }, removeItem: (k) => { delete items[k]; } };
})();
const sandbox = vm.createContext({ localStorage: memoryStorage });
for (const file of ["pack.js", "extract.js", "core.js"]) {
  const full = path.join(root, "docs/assets/js", file);
  vm.runInContext(readFileSync(full, "utf8"), sandbox, { filename: full });
}
const demo = sandbox.RINAVI;

// ---------------------------------------------------------------- 1. service packs
const servicesDir = path.join(root, "catalog/services");
const catalogServices = [];
for (const department of readdirSync(servicesDir, { withFileTypes: true })) {
  if (!department.isDirectory()) continue;
  for (const service of readdirSync(path.join(servicesDir, department.name), { withFileTypes: true })) {
    const dir = path.join(servicesDir, department.name, service.name);
    if (service.isDirectory() && existsSync(path.join(dir, "service.json"))) catalogServices.push(dir);
  }
}

check("demo lists exactly the services in catalog/", () => {
  const fromCatalog = catalogServices.map((dir) => readJson(path.join(dir, "service.json")).slug).sort();
  const fromDemo = plain(demo.catalog.services).map((s) => s.slug).sort();
  assert.deepEqual(fromDemo, fromCatalog, "Update the services in docs/assets/js/pack.js to match catalog/services.");
});

for (const dir of catalogServices) {
  const service = readJson(path.join(dir, "service.json"));
  const packPath = path.join(dir, "versions", service.latest_version, "service_pack.json");
  check(`service.json for ${service.slug} matches the demo`, () => {
    const copy = demo.catalog.services.find((s) => s.slug === service.slug);
    assert.ok(copy, `${service.slug} is missing from docs/assets/js/pack.js`);
    assert.deepStrictEqual(plain(copy), service, "Copy the new service.json values into docs/assets/js/pack.js.");
  });
  check(`service_pack.json ${service.latest_version} for ${service.slug} matches the demo`, () => {
    const copy = demo.catalog.packs[service.slug];
    assert.ok(copy, `no pack for ${service.slug} in docs/assets/js/pack.js`);
    assert.deepStrictEqual(plain(copy), readJson(packPath), "Copy the new service_pack.json into docs/assets/js/pack.js.");
  });
}

// ---------------------------------------------------------------- 2. extraction rule text
const python = readFileSync(EXTRACTION_PY, "utf8");
const rules = demo.extract.rules;
const QUOTED = String.raw`r"((?:[^"\\]|\\.)*)"`;
// "’" and the character itself mean the same inside a regex, so compare them as one.
const unescapeU = (s) => s.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));

check("extraction field patterns match extraction.py", () => {
  const re = new RegExp(String.raw`"(\w+)":\s*re\.compile\(\s*${QUOTED},\s*re\.IGNORECASE\s*\)`, "g");
  const fromPython = {};
  for (const [, key, pattern] of python.matchAll(re)) fromPython[key] = unescapeU(pattern.replace("(?P<value>", "("));
  assert.ok(Object.keys(fromPython).length >= 7, "could not read _PATTERNS from extraction.py; update this script");
  const fromDemo = {};
  for (const [key, regex] of Object.entries(rules.PATTERNS)) {
    assert.equal(regex.flags, "i", `${key} must be case-insensitive, like re.IGNORECASE`);
    fromDemo[key] = unescapeU(regex.source);
  }
  assert.deepStrictEqual(fromDemo, fromPython, "A pattern in docs/assets/js/extract.js differs from extraction.py.");
});

check("extraction field keys match FIELD_KEYS", () => {
  const block = /FIELD_KEYS\s*=\s*\(([^)]*)\)/.exec(python);
  assert.ok(block, "could not read FIELD_KEYS from extraction.py; update this script");
  const keys = [...block[1].matchAll(/"(\w+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(Object.keys(rules.PATTERNS), keys);
});

check("extraction helper patterns match extraction.py", () => {
  // The demo anchors some patterns because Python uses .match() or .fullmatch() on them.
  const table = {
    _AMOUNT: ["AMOUNT", false, false],
    _SCALE_WORD: ["SCALE_WORD", false, false],
    _PER_PERIOD: ["PER_PERIOD", false, false],
    _PERIOD_ADVERB: ["PERIOD_ADVERB", false, false],
    _PERIOD_SHORT: ["PERIOD_SHORT", false, false],
    _PERIOD_UNIT_LINE: ["PERIOD_UNIT_LINE", false, false],
    _FOREIGN_CURRENCY: ["FOREIGN_CURRENCY", false, false],
    _LEADING_MINUS: ["LEADING_MINUS", false, false],
    _INR_EXPRESSION: ["INR_EXPRESSION", true, true],
    _CURRENCY_PREFIX: ["CURRENCY_PREFIX", false, false],
    _PAREN_AMOUNT: ["PAREN_AMOUNT", true, false],
    _TWELVE_DIGITS: ["TWELVE_DIGITS", false, false],
    _IDENTIFIER_LINE: ["IDENTIFIER_LINE", false, false],
    _ISO_DATE: ["ISO_DATE", true, true],
    _DAY_FIRST_DATE: ["DAY_FIRST_DATE", true, true],
  };
  // A pattern may be split over adjacent raw string literals to stay inside the line length; join them.
  const re = new RegExp(String.raw`^(_[A-Z_]+)\s*=\s*re\.compile\(\s*((?:${QUOTED}\s*)+)(?:,\s*re\.IGNORECASE\s*,?\s*)?\)`, "gm");
  const pieces = new RegExp(QUOTED, "g");
  const fromPython = Object.fromEntries(
    [...python.matchAll(re)].map((m) => [m[1], [...m[2].matchAll(pieces)].map((p) => p[1]).join("")]),
  );
  for (const [pyName, [jsName, anchoredStart, anchoredEnd]] of Object.entries(table)) {
    assert.ok(pyName in fromPython, `${pyName} not found in extraction.py; update this script`);
    let source = unescapeU(rules[jsName].source);
    if (anchoredStart) source = source.replace(/^\^/, "");
    if (anchoredEnd) source = source.replace(/\$$/, "");
    assert.equal(source, unescapeU(fromPython[pyName]), `${jsName} differs from ${pyName} in extraction.py`);
  }
});

// ---------------------------------------------------------------- 3. extraction behaviour
const fixtures = [
  ...demo.SAMPLES.map((s) => s.text),
  "Name: Asha Verma\nFather's name: Rakesh Verma\nDOB: 12/03/1994\nGender: Female\nAddress: 14 Sample Lane, Delhi\nIncome: Rs 2,40,000\nAadhaar: 0000 0000 0000",
  "Name: A\r\nIncome: 5",
  "\uFEFFName: Asha Devi\nIncome: 120000",
  "   Name   :   Asha    Verma  \n\tAddress\t:\t1  High  St",
  "Applicant Name: B\nName: ignored second name",
  "Name:\nName: \nGender:",
  "no recognised lines here",
  "",
  "\n\n\nName: on line four",
  "Aadhaar number: 1234 5678 9012",
  ...["Name of Applicant: Asha Devi", "Name of the Applicant: Asha Devi", "Name of Father: Ram Lal", "Name of the Husband: Ram Lal", "Name of Applicant's Father: X"],
  ...["Sex: Female", "Permanent Address: 14 Sample Lane", "Residential address: 2 High St, Delhi", "Present Address: 9 Road", "Current address: 7 Lane", "Aadhaar No: 1234 5678 9012", "Aadhaar No.: 1234 5678 9012", "Aadhar number: 1234 5678 9012", "Aadhaar Nos: 1"],
  "Name of Applicant: Asha Devi\nAadhaar No: 1234 5678 9012",
  "Name of Applicant: Asha\nName: second ignored",
  "Aadhaar: 12345",
  "Address: only an address",
  "Income: 10\nAadhaar: 1",
  ...["Father's name: X", "Father\u2019s Name: Y", "Fathers name: Z", "Father\u2018s name: W", "Father`s name: V", "Father name: U"],
  ...["Husband's name: R", "Husband\u2019s Name: S", "Husbands name: T", "Husband name: Q", "Husband/Father name: P"],
  ...["Male", "FEMALE", "other", "Non-binary", " female "].map((g) => `Gender: ${g}`),
  ...["2000-02-31", "31/12/2000", "31-12-2000", "2000-12-31", "0050-01-01", "0000-01-01", "29/02/2000", "29/02/1900", "12 March 1994", "1994-3-12", "00/00/2000"].map((d) => `DOB: ${d}`),
  "Date of birth : 1994-03-12",
  ...[
    "Rs 120,000.00", "Rs. 1,20,000", "INR 50000", "\u20b91,20,000", "1.2 lakh", "2 lacs", "3 crore", "5 million",
    "(5,000)", "-5000", "Rs -5,000", "INR -5000", "Rs. (5,000)", "(5,000) approx", "Rs 5,000-7,000", "1,20,000 or 80,000", "Rs 5,000 to 7,000", "Rs 1,20,000 (FY 2023-24)", "Rs 5,000.50",
    "12,000 per month", "Rs 12000 p.m.", "Rs. 12,000/month", "INR 1000 monthly", "Rs 500 per day", "Rs 1,20,000 per annum",
    "12000 pm", "Rs 9,000 / mo", "250 per week", "Rs 3,00,000 quarterly",
    "0", "Rs 0", "0.00", "Rs 0.50", "000", "007", "abc", "12,34,567", "Rs 1000.50", "about 5000 per year", "", "Rs",
  ].map((v) => `Annual income: ${v}`),
  "Income: 240000",
  // Income edge cases: other minus signs, other currencies, other periods, a wrapped qualifier, extra words.
  ...[
    "\u22125,000", "Rs \u22125,000", "\u20135000", "Rs \u20145,000", "\uff0d5000", "\ufe635000", "Rs 5,000\u20137,000",
    "$5,000", "USD 5000", "Rs 5,000 USD", "\u20ac5000", "\u00a35000", "5000 dollars", "EUR 120000",
    "Rs 6,000 fortnightly", "Rs 6,000 per fortnight", "Rs 6,000 biweekly", "Rs 6,000 bi-weekly", "Rs 100 hourly", "Rs 100 per hour",
    "Rs 6,000 / week", "Rs 6,000/hr", "Rs 6,000 a month", "Rs 6,000 every month", "Rs 6,000 half-yearly",
    "Rs 1,20,000/-", "Rs. 1,20,000 only", "Rs 1,20,000 annually", "INR 120000 p.a.", "120000 per year", "Rs 1,20,000.",
    "about 5000 per year", "approx 120000", "Rs 120000 (approx)", "Rs 120000 net", "5000 rupees",
  ].map((v) => `Annual income: ${v}`),
  "Income: Rs 12,000\nper month",
  "Income: Rs 12,000 /\nmonth",
  "Income: Rs 12,000\nfortnightly",
  "Income: Rs 1,20,000\nlakh",
  "Income: 5000\nUSD",
  "Income: Rs 1,20,000\nIssued by the Tehsildar",
  "Income: Rs 1,20,000\nAddress: 5 Lane",
  "Income: Rs 1,20,000\n\nper month",
  "Income: Rs 1,20,000\n" + "per month ".repeat(8),
  // Decimal digits of other scripts: Python's \d and int() read them, so the demo must too.
  ...[
    "\u20b9 \u0967,\u0968\u0966,\u0966\u0966\u0966", "\u0967\u0968\u0966\u0966\u0966\u0966", "\u0966", "\u0967,\u0968\u0966,\u0966\u0966\u0966 or \u096e\u0966,\u0966\u0966\u0966",
    "\u0967\u0968\u0966\u0966\u0966\u0966 per month", "(\u096b,\u0966\u0966\u0966)", "-\u096b\u0966\u0966\u0966", "Rs \u0967,\u0968\u0966,\u0966\u0966\u0966.\u096b\u0966",
    "\u09e7\u09e8\u09e6\u09e6\u09e6\u09e6", "\u0be7\u0be8\u0be6\u0be6\u0be6\u0be6", "\u0661\u0662\u0660\u0660\u0660\u0660", "\u06f1\u06f2\u06f0\u06f0\u06f0\u06f0",
    "\uff11\uff12\uff10\uff10\uff10\uff10", "\u0a67\u0a68\u0a66\u0a66", "\u0ae7\u0ae8\u0ae6", "\u0b67\u0b68\u0b66", "\u0c67\u0c68\u0c66", "\u0ce7\u0ce8\u0ce6", "\u0d67\u0d68\u0d66",
    "1\u0968\u0966,000", "\u0967\u0968\u0966\u0966\u0966\u0966 lakh",
  ].map((v) => `Annual Income: ${v}`),
  ...[
    "\u0966\u0967/\u0966\u0967/\u0967\u096f\u096f\u0966", "\u0967\u096f\u096f\u0966-\u0966\u0967-\u0966\u0967", "\u0969\u0967/\u0966\u0968/\u0968\u0966\u0966\u0966",
    "\u0968\u096f/\u0966\u0968/\u0968\u0966\u0966\u0966", "\u0968\u096f/\u0966\u0968/\u0967\u096f\u0966\u0966", "01/\u0966\u0967/1990", "\u09e6\u09e7-\u09e6\u09e7-\u09e7\u09ef\u09ef\u09e6",
    "\u0966\u0966\u0966\u0967-\u0966\u0967-\u0966\u0967", "\u0966\u0966\u0966\u0966-\u0966\u0967-\u0966\u0967",
  ].map((d) => `Date of Birth: ${d}`),
  "Address: House 12, Gali 4, Block B\nSector 7, Rohini, New Delhi 110085\nAnnual Income: Rs 1,20,000",
  "Address: 14, Nehru Colony\nGender: Female\nAddress-like prose without digits or commas",
  "Address: 1 A Road\n2 B Road\n3 C Road\n4 D Road\n\n5 E Road",
  "Address: Flat 4\n   Block C,   Sector 9  \nName: Asha",
  "Address: Main Street\nplain words only\n12 Next Street",
  "Address: x\n" + "9 ".repeat(60),
  "Address: 3 Lane\nAnnual Income: 5",
  // A restricted number must not survive inside any other field (QA report, Aadhaar in an address).
  "Address: 14 Synthetic Colony\nAadhaar 1234 5678 9012\n",
  "Address: 14 Synthetic Colony\nAadhaar: 1234 5678 9012\n",
  "Address: 14 Synthetic Colony\nAadhar no 1234 5678 9012",
  "Address: 14 Synthetic Colony\nUID 1234 5678 9012",
  "Address: 14 Synthetic Colony\n123456789012",
  "Address: 14 Synthetic Colony\n1234-5678-9012",
  "Address: 14 Synthetic Colony 1234 5678 9012",
  "Address: 14 Synthetic Colony\n\u0967\u0968\u0969\u096a \u096b\u096c\u096d\u096e \u096f\u0966\u0967\u0968",
  "Address: 14 Synthetic Colony\n123456789012345",
  "Address: 14 Synthetic Colony\nAadhaar on file, Block 4",
  "Address: 14 Synthetic Colony\nBlock 4, 110085 Delhi",
  "Name: 123456789012\nGender: 123456789012",
  "Annual Income: 123456789012",
  "Annual Income: 1234 5678 9012",
  "Address: 12 Lane\nAadhaar 1234 5678 9012\nAnnual Income: Rs 1,20,000",
];

function runPython(texts) {
  const program = [
    "import importlib.util, json, sys, types",
    "sys.modules['pypdf'] = types.ModuleType('pypdf'); sys.modules['pypdf'].PdfReader = None",
    "spec = importlib.util.spec_from_file_location('extraction', sys.argv[1])",
    "mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)",
    "out = []",
    "for text in json.load(sys.stdin):",
    "    found = mod.extract_candidates(text)",
    "    out.append({'classification': mod.classify(found), 'fields': [",
    "        {'field_key': c.field_key, 'value': c.value, 'confidence': c.confidence, 'locator': c.locator}",
    "        for c in found if c.field_key != 'aadhaar_number']})",
    "print(json.dumps(out))",
  ].join("\n");
  const candidates = process.env.PYTHON ? [process.env.PYTHON] : ["python3", "python"];
  for (const exe of candidates) {
    // Probe first: on some systems "python3" is a stub that exists but does not run.
    const probe = spawnSync(exe, ["--version"], { encoding: "utf8" });
    const version = /^Python 3\.(\d+)/.exec(`${probe.stdout || ""}${probe.stderr || ""}`);
    if (probe.error || probe.status !== 0 || !version || Number(version[1]) < 10) continue;
    // -X utf8 forces UTF-8 for stdin/stdout even under -I: isolated mode ignores
    // PYTHONUTF8, and on Windows the locale would otherwise read the fixture
    // JSON as cp1252 and mangle curly apostrophes before they reach Python.
    const result = spawnSync(exe, ["-I", "-X", "utf8", "-c", program, EXTRACTION_PY], { input: JSON.stringify(texts), encoding: "utf8" });
    if (result.status !== 0) throw new Error(`${exe} failed:\n${result.stderr}`);
    return JSON.parse(result.stdout);
  }
  throw new Error("Python 3.10+ was not found. Install it, or set PYTHON to its path.");
}

check(`extraction.py and extract.js agree on ${fixtures.length} fixtures`, () => {
  const expected = runPython(fixtures);
  const mismatches = [];
  fixtures.forEach((text, i) => {
    const got = plain(demo.extract(text));
    const actual = { classification: got.classification, fields: got.fields };
    try {
      assert.deepStrictEqual(actual, expected[i]);
    } catch {
      mismatches.push(`input ${JSON.stringify(text)}\n  extraction.py: ${JSON.stringify(expected[i])}\n  extract.js:    ${JSON.stringify(actual)}`);
    }
  });
  assert.equal(mismatches.length, 0, `${mismatches.length} fixture(s) differ:\n${mismatches.join("\n")}`);
});

// ------------------------------------------------- 4. the five trust-page promises
// D8: the static demo is an illustration, not a twin, and this guard covers exactly the five
// promises printed on the trust page. the whole data layer runs here in the same sandbox as
// pack.js, on the in-memory localStorage above.
const store = demo.store;
const ALL_PURPOSES = Object.values(store.PURPOSE);
const SLUG = "delhi-income-certificate";
const AADHAAR_DIGITS = "0000 0000 0000";
// Synthetic, and deliberately unlike any sample: a leak is easy to spot in a failure message.
const FIXTURE = {
  name: "Zzyzx Quorbett",
  address: "42 Fictitious Lane, Nowhere",
  income: "987654",
  aadhaar: "1234 5678 9012",
};
const FIXTURE_TEXT = [
  `Name: ${FIXTURE.name}`,
  `Address: ${FIXTURE.address}`,
  `Annual income: Rs ${FIXTURE.income}`,
  `Aadhaar number: ${FIXTURE.aadhaar}`,
  "",
].join("\n");

// One complete, realistic session: every promise past the first needs documents, a profile,
// a draft and a finished packet to look at.
function seedSession() {
  store.eraseAll();
  for (const purpose of ALL_PURPOSES) store.grant(purpose);

  const documents = {};
  for (const sample of demo.SAMPLES) {
    documents[sample.key] = store.addDocument(
      { name: sample.filename, size: sample.text.length },
      sample.text,
    );
  }
  store.promote(documents.identity.id);

  const draft = store.createDraft(SLUG);
  const values = {
    applicant_name: "Asha Verma",
    father_or_husband_name: "Rakesh Verma",
    date_of_birth: "1994-03-12",
    gender: "Female",
    residence_address: "14 Sample Lane, Delhi",
    annual_income: "240000",
    purpose: "Scholarship application",
  };
  for (const [fieldId, value] of Object.entries(values)) {
    store.setField(draft.id, fieldId, value);
  }
  store.linkDocument(draft.id, documents.identity.id, "identity_proof");
  store.linkDocument(draft.id, documents.identity.id, "residence_proof");
  store.linkDocument(draft.id, documents.income.id, "income_evidence");
  store.setDeclaration(draft.id, true);

  return { documents, draft, record: store.completeDraft(draft.id) };
}

check("trust page 1: consent is required, the four purposes are listed, withdrawal takes effect", () => {
  store.eraseAll();
  assert.deepEqual(plain(store.PURPOSE_LIST), [
    "documents.processing",
    "profile.storage",
    "applications.preparation",
    "locker.tracking",
  ]);

  const refused = (fn) =>
    assert.throws(
      fn,
      (error) => error.status === 403 && error.code === "consent_required",
      "a purpose with no grant must fail with 403 consent_required",
    );
  refused(() => store.addDocument({ name: "note.txt", size: 4 }, "Name: A\n"));

  store.grant(store.PURPOSE.documents);
  const document = store.addDocument({ name: "note.txt", size: 4 }, "Name: A\n");
  assert.ok(document.id);

  const grant = store
    .listGrants()
    .find(
      (record) =>
        record.purpose === store.PURPOSE.documents && record.withdrawn_at === null,
    );
  assert.ok(grant, "the grant must be active before it is withdrawn");
  store.withdraw(grant.id);
  assert.equal(store.hasConsent(store.PURPOSE.documents), false);
  refused(() => store.addDocument({ name: "note.txt", size: 4 }, "Name: A\n"));
});

check("completion and promotion require both purposes", () => {
  store.eraseAll();
  const refused = (fn) =>
    assert.throws(
      fn,
      (error) => error.status === 403 && error.code === "consent_required",
    );

  store.grant(store.PURPOSE.profile);
  refused(() => store.promote("missing-document"));
  store.grant(store.PURPOSE.documents);
  assert.throws(
    () => store.promote("missing-document"),
    (error) => error.status === 422,
    "with both grants, promotion must get past consent to the document lookup",
  );

  store.grant(store.PURPOSE.applications);
  refused(() => store.completeDraft("missing-draft"));
  store.grant(store.PURPOSE.locker);
  assert.throws(
    () => store.completeDraft("missing-draft"),
    (error) => error.status === 404,
    "with both grants, completion must get past consent to the draft lookup",
  );
});

check("trust page 2: a corrected value survives its source document, an untouched one is re-checked", () => {
  store.eraseAll();
  store.grant(store.PURPOSE.documents);
  store.grant(store.PURPOSE.profile);

  const document = store.addDocument(
    { name: "identity.txt", size: FIXTURE_TEXT.length },
    FIXTURE_TEXT,
  );
  assert.equal(document.status, "processed", "the fixture must extract cleanly");
  store.promote(document.id);

  const promoted = store.listProfile();
  const name = promoted.find((value) => value.field_key === "full_name");
  const address = promoted.find((value) => value.field_key === "address");
  assert.ok(name && address, "the fixture must seed a name and an address");

  store.correctValue(name.id, "Zzyzx Q. Quorbett");
  store.deleteDocument(document.id);

  const after = store.listProfile();
  const corrected = after.find((value) => value.id === name.id);
  const untouched = after.find((value) => value.id === address.id);
  assert.equal(corrected.status, "confirmed");
  assert.equal(corrected.value, "Zzyzx Q. Quorbett");
  assert.equal(corrected.source_document_id, null);
  assert.equal(untouched.status, "stale", "an untouched value must be marked for re-check");
  assert.equal(untouched.value, FIXTURE.address);
  assert.match(untouched.stale_reason, /deleted/);
});

check("trust page 3: document and account erasure work after withdrawal", () => {
  const { documents, draft } = seedSession();

  for (const grant of store.listGrants().filter((record) => record.withdrawn_at === null)) {
    store.withdraw(grant.id);
  }
  for (const purpose of ALL_PURPOSES) {
    assert.equal(store.hasConsent(purpose), false, `${purpose} was not withdrawn`);
  }

  store.deleteDocument(documents.identity.id);
  assert.ok(
    !store.listDocuments().some((document) => document.id === documents.identity.id),
    "the document survived erasure",
  );

  store.deleteDraft(draft.id);
  assert.ok(
    !store.listDraftStubs().some((stub) => stub.id === draft.id),
    "the draft survived erasure",
  );

  store.eraseAll();
  for (const [name, count] of Object.entries(store.stats())) {
    assert.equal(count, 0, `${name} survived account erasure`);
  }
  assert.deepEqual(plain(store.listAudit()), []);
});

check("trust page 4: audit entries carry no document text, names or numbers", () => {
  store.eraseAll();
  for (const purpose of ALL_PURPOSES) store.grant(purpose);

  const document = store.addDocument(
    { name: "session.txt", size: FIXTURE_TEXT.length },
    FIXTURE_TEXT,
  );
  store.promote(document.id);
  const draft = store.createDraft(SLUG);
  store.setField(draft.id, "purpose", FIXTURE.address);

  const entries = store.listAudit();
  assert.ok(entries.length >= 4, "the session must leave audit entries");
  const forbidden = [
    FIXTURE.name,
    "Zzyzx",
    FIXTURE.address,
    "Fictitious",
    FIXTURE.income,
    FIXTURE.aadhaar,
    "1234",
    "5678",
    "9012",
  ];
  for (const entry of entries) {
    const detail = String(entry.detail ?? "");
    for (const secret of forbidden) {
      assert.ok(
        !detail.includes(secret),
        `audit ${entry.action} carries ${JSON.stringify(secret)}: ${detail}`,
      );
    }
    assert.ok(detail.length <= 60, `audit ${entry.action} carries too much text: ${detail}`);
  }
});

check("trust page 5: an Aadhaar line never reaches profile, draft, packet or audit", () => {
  const { documents, draft, record } = seedSession();

  const stored = store.getDocumentText(documents.identity.id);
  assert.ok(stored, "the demo records an identity document");
  assert.ok(
    !stored.includes(AADHAAR_DIGITS),
    "the Aadhaar number is still in the stored document text",
  );
  assert.ok(stored.includes("[not kept by RINAVI]"), "the Aadhaar line was not redacted");

  const surfaces = {
    documents: store.listDocuments(),
    profile: store.listProfile(),
    draft: store.getDraft(draft.id),
    packet: record,
    audit: store.listAudit(),
  };
  for (const [name, value] of Object.entries(surfaces)) {
    const serialized = JSON.stringify(value);
    assert.ok(!/aadhaar/i.test(serialized), `${name} mentions Aadhaar`);
    assert.ok(!serialized.includes(AADHAAR_DIGITS), `${name} carries the Aadhaar digits`);
  }
});

check("trust page 5: an Aadhaar number without a colon, or inside an address, is not kept either", () => {
  store.eraseAll();
  for (const purpose of ALL_PURPOSES) store.grant(purpose);
  const digits = "123456789012";
  const variants = [
    `Address: 14 Synthetic Colony\nAadhaar 1234 5678 9012\n`,
    `Address: 14 Synthetic Colony\nAadhar No 1234 5678 9012\n`,
    `Address: 14 Synthetic Colony\n${digits}\n`,
    `Address: 14 Synthetic Colony 1234-5678-9012\n`,
    `Aadhaar No: 1234 5678 9012\nAddress: 14 Synthetic Colony\n`,
  ];
  for (const text of variants) {
    const document = store.addDocument({ name: "variant.txt", size: text.length }, text);
    store.promote(document.id);
    const stored = store.getDocumentText(document.id);
    const surfaces = { stored, documents: store.listDocuments(), profile: store.listProfile(), audit: store.listAudit() };
    for (const [name, value] of Object.entries(surfaces)) {
      const flat = (typeof value === "string" ? value : JSON.stringify(value)).replace(/[ -]/g, "");
      assert.ok(!flat.includes(digits), `${name} keeps the number for ${JSON.stringify(text)}`);
    }
  }
});

// ------------------------------------------------- 5. escaping in the demo's HTML
// The pages are built as HTML strings, so anything a visitor types must be escaped on the way in.
runEscapingChecks(check, root);

// ------------------------------------------------- 6. blocked storage and impossible dates in the demo
runStorageChecks(check, root);

// ------------------------------------------------- 7. what the demo says about document types
runDocumentChecks(check, root);

if (failures.length) {
  console.error(`\n${failures.length} check(s) failed. The demo under docs/ has drifted from the code it copies.`);
  process.exit(1);
}
console.log("\nDemo is in step with the catalog and the extraction rules.");
