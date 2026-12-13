// Guards the static demo's behaviour when the browser refuses to store data (called from
// check_demo_sync.mjs, so it runs in CI).
//
// The demo keeps everything in localStorage. When storage is blocked or full, a change must not
// be reported as saved: the data layer throws and drops the change, so a page shows an error
// instead of moving on to a page that cannot find what was "saved". Signing out and erasing
// still work with storage unavailable. Dates must also be real calendar dates, as in the backend.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";

function load(root) {
  const store = {};
  const flags = { broken: false };
  const context = vm.createContext({
    console,
    localStorage: {
      getItem: (k) => store[k] ?? null,
      setItem: (k, v) => {
        if (flags.broken) throw new Error("QuotaExceededError");
        store[k] = v;
      },
      removeItem: (k) => { delete store[k]; },
    },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  });
  context.globalThis = context;
  context.window = context;
  for (const file of ["pack.js", "extract.js", "core.js"]) {
    vm.runInContext(readFileSync(path.join(root, "docs/assets/js", file), "utf8"), context, { filename: file });
  }
  return { R: context.RINAVI, S: context.RINAVI.store, flags, store };
}

const isStorageError = (e) => e && e.name === "ApiError" && e.status === 507 && e.code === "storage_unavailable";

export function runStorageChecks(check, root) {
  check("demo: a real calendar date is accepted, an impossible one is not", () => {
    const { S } = load(root);
    for (const ok of ["1994-03-12", "2024-02-29", "0001-01-01", "9999-12-31"]) assert.ok(S._isRealDate(ok), ok);
    for (const bad of ["2026-02-30", "2025-02-29", "1900-02-29", "9999-99-99", "2026-13-01", "2026-04-31", "0000-01-01", "2026-1-01", "26-01-01", ""]) {
      assert.ok(!S._isRealDate(bad), bad);
    }
  });

  check("demo: a draft date field rejects 2026-02-30 and accepts a real date", () => {
    const { R, S } = load(root);
    S.signIn("Check");
    for (const purpose of Object.keys(R.LABELS.purpose)) S.grant(purpose);
    const draft = S.createDraft(R.catalog.services[0].slug);
    const field = S.getDraft(draft.id).template_snapshot.fields.find((f) => f.format === "date");
    assert.ok(field, "the first service has no date field, so this check proves nothing; pick another service");
    const issues = (value) => {
      S.setField(draft.id, field.id, value);
      return S.getDraft(draft.id).validation.filter((i) => i.field_id === field.id && i.code === "bad_format");
    };
    assert.equal(issues("2026-02-30").length, 1);
    assert.equal(issues("1994-03-12").length, 0);
  });

  check("demo: changes that cannot be stored are refused and dropped, not reported as saved", () => {
    const { R, S, flags } = load(root);
    S.signIn("Check");
    for (const purpose of Object.keys(R.LABELS.purpose)) S.grant(purpose);
    const slug = R.catalog.services[0].slug;
    const draft = S.createDraft(slug);
    const field = S.getDraft(draft.id).template_snapshot.fields.find((f) => !f.binding);

    flags.broken = true;
    assert.throws(() => S.setField(draft.id, field.id, "typed while storage is blocked"), isStorageError);
    assert.throws(() => S.createDraft(slug), isStorageError);
    assert.throws(() => S.grant("documents.processing"), isStorageError);
    assert.ok(S.storageFailed(), "the failure flag should be set so the page can say so");

    flags.broken = false;
    S._reset();
    assert.equal(S.listDrafts().length, 1, "the draft that could not be stored must not appear");
    const entry = S.getDraft(draft.id).values[field.id];
    assert.ok(!entry || entry.value !== "typed while storage is blocked", "the blocked edit was kept");
    S.grant("documents.processing");
    assert.ok(!S.storageFailed(), "the flag should clear after a successful save");
  });

  check("demo: sign-in fails visibly when storage is blocked and works once it is not", () => {
    const { S, flags } = load(root);
    flags.broken = true;
    assert.throws(() => S.signIn("Check"), isStorageError);
    assert.equal(S.user(), null);
    flags.broken = false;
    assert.equal(S.signIn("Check").name, "Check");
  });

  check("demo: sign-out and erase still work when storage is blocked", () => {
    const { S, flags, store } = load(root);
    S.signIn("Check");
    flags.broken = true;
    S.signOut();
    assert.equal(S.user(), null);
    S.eraseAll();
    flags.broken = false;
    assert.equal(Object.keys(store).length, 0, "erase should leave nothing stored");
  });

  check("demo: a twelve-digit number saved by an older version is scrubbed when the state loads", () => {
    const { S, store } = load(root);
    const number = "123412341234"; // synthetic, not a real number
    const old = {
      v: 1,
      user: { name: "Check" },
      consents: [],
      audit: [],
      documents: [{
        id: "doc_" + number, created_at: "2026-12-01T10:00:00.000Z", original_filename: "a.txt",
        text: "Address: 4 Lane " + number, status: "processed", classification: "income",
        fields: [{ key: "address", value: "4 Lane, 1234 1234 1234", confidence: "low" }],
      }],
      profile: [{ id: "p_1", field_key: "address", value: "4 Lane " + number, corrections: [{ before: number }] }],
      drafts: [{ id: "d_1", values: { address: { value: "x " + number, origin: "profile" }, name: { value: "Asha Devi" } } }],
      cases: [{ id: "c_1", packet_text: "Address: " + number }],
    };
    store["rinavi.demo.v1"] = JSON.stringify(old);

    S.listDocuments(); // loading the state is what scrubs it
    const saved = JSON.parse(store["rinavi.demo.v1"]);
    const text = JSON.stringify({ d: saved.documents[0].text, f: saved.documents[0].fields, p: saved.profile, r: saved.drafts, c: saved.cases });
    assert.ok(!/\d{12}|\d{4}[ -]\d{4}[ -]\d{4}/.test(text), "a twelve-digit number is still in the saved state");
    assert.equal(saved.drafts[0].values.name.value, "Asha Devi", "ordinary values must be left alone");
    assert.equal(saved.documents[0].id, "doc_" + number, "generated ids must not be rewritten");
    assert.equal(saved.documents[0].created_at, "2026-12-01T10:00:00.000Z");
  });

  check("demo: a draft is pre-filled from the profile only while profile storage is allowed", () => {
    const { R, S } = load(root);
    S.signIn("Check");
    for (const purpose of Object.keys(R.LABELS.purpose)) S.grant(purpose);
    const slug = R.catalog.services[0].slug;
    const document = S.addDocument({ name: "income.txt", size: 40 }, "Applicant Name: Asha Devi\n");
    S.promote(document.id);
    S.listProfile().forEach((v) => S.confirmValue(v.id));
    const prefilled = (draft) => Object.values(S.getDraft(draft.id).values).filter((v) => v.origin === "profile");

    const first = S.createDraft(slug);
    assert.ok(prefilled(first).length > 0, "the draft should be pre-filled while profile storage is allowed");

    S.withdraw(S.activeGrant("profile.storage").id);
    assert.equal(prefilled(S.createDraft(slug)).length, 0, "a new draft must not read the withdrawn profile");
    const before = JSON.stringify(S.getDraft(first.id).values);
    S.refreshDraft(first.id);
    assert.equal(JSON.stringify(S.getDraft(first.id).values), before, "refresh must leave the draft's values alone");

    S.grant("profile.storage");
    assert.ok(prefilled(S.createDraft(slug)).length > 0, "allowing profile storage again restores pre-filling");
  });
}
