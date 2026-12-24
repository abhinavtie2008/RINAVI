// Guards what the static demo says about document types (called from check_demo_sync.mjs, so it
// runs in CI). D8 scopes the main guard to the trust-page promises; this adds one more, small
// promise: the demo never presents an image as readable, never says text recognition is coming,
// and always points the visitor at a text-based PDF or TXT file.
//
// It reads what a visitor can see: the unsupported-type error, the note under an uploaded image,
// the upload hint, and (by pattern) every demo script and page. It is not a copy editor: it fails
// only on the specific claims that would mislead about what RINAVI can read.

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";

function load(root) {
  const items = {};
  const context = vm.createContext({
    console,
    localStorage: {
      getItem: (k) => items[k] ?? null,
      setItem: (k, v) => { items[k] = String(v); },
      removeItem: (k) => { delete items[k]; },
    },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  });
  context.globalThis = context;
  context.window = context;
  for (const file of ["pack.js", "extract.js", "core.js"]) {
    vm.runInContext(readFileSync(path.join(root, "docs/assets/js", file), "utf8"), context, { filename: file });
  }
  return { R: context.RINAVI, S: context.RINAVI.store };
}

// Wording that says, or hints, that image reading exists or will exist, or that lists images as
// plain supported types. Each entry is a phrase the demo used to carry or could drift back to.
const FORBIDDEN = [
  [/Supported types/i, "lists supported types without saying images cannot be read"],
  [/PDF, PNG, JPEG(,| or) (and )?TXT/i, "lists PNG and JPEG beside PDF and TXT as if all were readable"],
  [/\b(images?|png|jpe?g|scans?|ocr|text recognition)\b[^.\n]{0,80}\b(yet|soon|coming|later|planned|will be|wait)/i, "implies image reading is coming"],
  [/\b(yet|soon|coming|later|planned)\b[^.\n]{0,40}\b(images?|ocr|text recognition)\b/i, "implies image reading is coming"],
  [/\bimages? (are|is|can be) (read|extracted|processed|scanned)\b/i, "says images are read"],
  [/\bOCR (is )?(available|enabled|supported)\b/i, "says OCR is available"],
];

function demoFiles(root) {
  const dir = path.join(root, "docs");
  const files = readdirSync(path.join(dir, "assets/js")).filter((f) => f.endsWith(".js")).map((f) => path.join(dir, "assets/js", f));
  for (const f of readdirSync(dir)) if (f.endsWith(".html")) files.push(path.join(dir, f));
  return files;
}

export function runDocumentChecks(check, root) {
  const consented = () => {
    const { R, S } = load(root);
    S.signIn("Check");
    for (const purpose of Object.keys(R.LABELS.purpose)) S.grant(purpose);
    return { R, S };
  };

  check("demo upload wording 1: an image is never ready, and its note says it cannot be read", () => {
    const { R, S } = consented();
    for (const name of ["scan.png", "photo.jpg", "photo.jpeg"]) {
      const doc = S.addDocument({ name, size: 1024 }, null);
      assert.equal(doc.status, "needs_attention", `${name} is shown as ${doc.status}`);
      assert.equal(doc.fields.length, 0, `${name} has extracted fields`);
      assert.equal(doc.note, "ocr_not_configured", `${name} has note ${doc.note}`);
    }
    const note = R.LABELS.note.ocr_not_configured;
    assert.match(note, /image/i, "the image note does not mention images");
    assert.match(note, /not configured|could not read|cannot read/i, "the image note does not say the image cannot be read");
  });

  check("demo upload wording 2: the image note and the unsupported-type error point to TXT (the demo) and text-based PDFs (the full app)", () => {
    const { R, S } = consented();
    // The demo reads TXT only; the full app also reads text-based PDFs. Both are named, and the
    // demo does not tell a visitor to upload something it cannot read.
    assert.match(R.LABELS.note.ocr_not_configured, /Upload a TXT file/, "the image note has no next step");
    assert.match(R.LABELS.note.ocr_not_configured, /text-based PDFs/, "the image note does not name the full app's readable types");
    let error;
    try {
      S.addDocument({ name: "notes.docx", size: 10 }, null);
    } catch (e) {
      error = e;
    }
    assert.ok(error, "an unsupported file type was accepted");
    assert.equal(error.status, 415);
    assert.match(error.message, /Upload a TXT file/, "the unsupported-type error has no next step");
    assert.match(error.message, /text-based PDFs/, "the unsupported-type error does not name the full app's readable types");
    assert.doesNotMatch(error.message, /PNG|JPEG|JPG/i, "the unsupported-type error lists images as usable");
  });

  check("demo upload wording 3: the upload hint says image contents cannot be read", () => {
    const pages = readFileSync(path.join(root, "docs/assets/js/pages.js"), "utf8");
    const hint = pages.split("\n").find((line) => /type="file"/.test(line) === false && /This demo reads text files only/.test(line));
    assert.ok(hint, "the upload hint was not found in pages.js; update this check with it");
    assert.match(hint, /no image text recognition/i, "the upload hint does not say images cannot be read");
    assert.match(hint, /text file|TXT/, "the upload hint does not name a readable type");
  });

  check("demo upload wording 4: the demo accepts the same file types as the backend", () => {
    const { S } = consented();
    const backend = readFileSync(path.join(root, "backend/app/modules/vault/validation.py"), "utf8");
    const backendMimes = new Set(backend.match(/"(?:application|image|text)\/[a-z]+"/g).map((m) => m.slice(1, -1)));
    assert.deepEqual([...backendMimes].sort(), ["application/pdf", "image/jpeg", "image/png", "text/plain"], "the backend's accepted types changed; revisit the demo's upload wording");
    const demoMimes = new Set();
    for (const ext of ["pdf", "png", "jpg", "jpeg", "txt"]) demoMimes.add(S.addDocument({ name: `f.${ext}`, size: 10 }, ext === "txt" ? "Name: A" : null).mime);
    assert.deepEqual([...demoMimes].sort(), [...backendMimes].sort());
  });

  check("demo upload wording 5: no demo script or page lists images as readable or promises image reading", () => {
    for (const file of demoFiles(root)) {
      const lines = readFileSync(file, "utf8").split("\n");
      lines.forEach((line, i) => {
        for (const [pattern, why] of FORBIDDEN) {
          assert.ok(!pattern.test(line), `${path.relative(root, file)}:${i + 1} ${why}: ${line.trim().slice(0, 160)}`);
        }
      });
    }
  });
}
