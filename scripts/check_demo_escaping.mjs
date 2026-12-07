// Guards the static demo's HTML escaping (called from check_demo_sync.mjs, so it runs in CI).
//
// The demo builds its pages as HTML strings assigned to innerHTML. Anything a visitor types
// (the name they sign in with, an uploaded file's name and text, profile corrections, draft
// fields, case notes) must reach those strings escaped. This renders every page against a
// minimal DOM stub with markup payloads in all of those places, then fails if a payload
// appears as live markup in any page's HTML or in the header.
//
// It is a runtime check of the pages as they are, not a lint: a new unescaped interpolation
// of a user string shows up here only if its page is rendered with that string, so when a page
// gains a new user-supplied field, add that field to the seeding below.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";

const PAYLOADS = ["<img src=x onerror=alert(1)>", '"><svg onload=alert(2)>', "'><script>alert(3)</script>"];
// Specific to the payloads above: the demo's own markup (its logo is an <svg>) must not match.
const LIVE_MARKUP = [/<img src=x/i, /<svg onload/i, /<script>alert/i];
const ESCAPED_MARKER = /&lt;(?:img|svg|script)/;

function makeDom() {
  const store = {};
  const node = () => ({
    addEventListener() {}, removeEventListener() {}, querySelectorAll: () => [], setAttribute() {}, focus() {},
    appendChild() {}, remove() {}, showModal() {}, close() {}, dataset: {}, style: {}, value: "",
    classList: { add() {}, remove() {}, toggle() {} },
    querySelector: () => node(),
    set innerHTML(markup) { this._html = markup; },
    get innerHTML() { return this._html || ""; },
  });
  const nodes = {};
  const document = { ...node(), body: { dataset: {} }, createElement: node, activeElement: null, querySelector: (sel) => (nodes[sel] ??= node()) };
  const context = vm.createContext({
    document, console, setTimeout, clearTimeout, URLSearchParams, encodeURIComponent,
    CSS: { escape: (s) => s },
    localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    location: { search: "", pathname: "/page.html", assign() {} },
  });
  context.globalThis = context;
  context.window = context;
  return { context, node, nodes };
}

export function runEscapingChecks(check, root) {
  const dir = path.join(root, "docs/assets/js");
  const { context, node, nodes } = makeDom();
  for (const file of ["pack.js", "extract.js", "core.js", "ui.js", "pages.js"]) {
    vm.runInContext(readFileSync(path.join(dir, file), "utf8"), context, { filename: file });
  }
  const R = context.RINAVI;
  const S = R.store;
  const [A, B, C] = PAYLOADS;

  // Seed every place a visitor can put text.
  S.signIn(A);
  for (const purpose of Object.keys(R.LABELS.purpose)) S.grant(purpose);
  const income = S.addDocument(
    { name: `${B.replace(/\//g, "")}.txt`, size: 100 },
    `Name: ${A}\nFather's name: ${B}\nAddress: ${C}, 12\nAnnual Income: ${A}\nGender: ${B}\nDate of Birth: ${C}`,
  );
  const odd = S.addDocument({ name: `${C}.txt`, size: 10 }, `Income: ${A}`);
  S.promote(income.id);
  const identity = S.addDocument(
    { name: `${A.replace(/\//g, "")}x.txt`, size: 10 },
    `Aadhaar: 1234 5678 9012\nAddress: ${B}, 9`,
  );
  S.promote(identity.id);
  for (const value of S.listProfile()) {
    // Fields the form validates must stay valid so the draft can be completed into a case.
    const fixed = { annual_income: "240000", date_of_birth: "1994-03-12", gender: "female" }[value.field_key];
    S.correctValue(value.id, fixed || A);
    S.confirmValue(value.id);
  }
  const draft = S.createDraft(R.catalog.services[0].slug);
  const snapshot = S.getDraft(draft.id).template_snapshot;
  for (const field of snapshot.fields.filter((f) => !f.binding)) S.setField(draft.id, field.id, B);
  S.linkDocument(draft.id, identity.id, "identity_proof");
  S.linkDocument(draft.id, identity.id, "residence_proof");
  S.linkDocument(draft.id, income.id, "income_evidence");
  S.setDeclaration(draft.id, true);
  const record = S.completeDraft(draft.id);
  S.recordEvent(record.id, { type: "submitted", reference_number: A });
  S.recordEvent(record.id, { type: "acknowledged", acknowledgement_number: B });
  S.recordEvent(record.id, { type: "outcome_received", outcome_notes: C });

  const render = (page, id) => {
    const view = node();
    R.ui.params = () => new URLSearchParams(id ? `id=${encodeURIComponent(id)}` : "");
    R.pages[page](view);
    return view.innerHTML;
  };
  const noLiveMarkup = (html, where) => {
    for (const re of LIVE_MARKUP) assert.ok(!re.test(html), `${where}: a visitor-supplied string reaches innerHTML unescaped (${re})`);
  };

  // [page, record id, whether it shows visitor text (so the escaped payload must be visible), label]
  const pages = [
    ["landing", null, true], ["dashboard", null, true], ["catalog", null, false], ["service", null, false],
    ["consent", null, false], ["vault", null, true], ["document", income.id, true, "uploaded income text"], ["document", odd.id, true, "payload as file name"],
    ["profile", null, true], ["applications", null, false], ["draft", draft.id, true, "draft"], ["locker", null, true],
    ["case", record.id, true, "case"], ["packet", record.id, true, "case"], ["account", null, true], ["trust", null, false],
  ];
  for (const [page, id, showsText, label] of pages) {
    check(`demo ${page} page escapes visitor-supplied text${id ? ` (${label})` : ""}`, () => {
      const html = render(page, id);
      noLiveMarkup(html, page);
      if (showsText) assert.ok(ESCAPED_MARKER.test(html), `${page}: the payload was not rendered at all, so this check proves nothing; update the seeding`);
    });
  }
  // With every permission withdrawn, the vault and applications pages still list what is stored
  // (so it can be deleted) through a separate rendering path.
  check("demo vault and applications pages escape names when permissions are withdrawn", () => {
    for (const purpose of Object.keys(R.LABELS.purpose)) {
      const grant = S.activeGrant(purpose);
      if (grant) S.withdraw(grant.id);
    }
    // The vault lists file names, the applications page only catalog service names.
    for (const [page, showsText] of [["vault", true], ["applications", false]]) {
      const html = render(page, null);
      noLiveMarkup(html, `${page} (no permission)`);
      if (showsText) assert.ok(ESCAPED_MARKER.test(html), `${page} (no permission): the payload was not rendered, so this check proves nothing; update the seeding`);
    }
  });
  check("demo header escapes the visitor's name", () => {
    R.ui.renderHeader("dashboard");
    const html = nodes["#site-header"].innerHTML;
    noLiveMarkup(html, "header");
    assert.ok(ESCAPED_MARKER.test(html), "header: the name was not rendered, so this check proves nothing; update it");
  });
}
