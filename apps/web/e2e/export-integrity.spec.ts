import { expect, test } from "@playwright/test";

import {
  IDENTITY_LINES,
  INCOME_LINES,
  allowTracking,
  attachEvidence,
  makeTextPdf,
  openNewDraft,
  promoteAndConfirmProfile,
  signIn,
  uploadDocuments,
} from "./helpers";

// Citizen-controlled text (a typed value, a filename) must not be able to change
// the structure of the exported text or the packet. The stored value stays as
// typed; only the output is written safely. Line breaks and control characters
// are covered exhaustively by the backend tests; this is the browser journey.
const HOSTILE_PURPOSE = "Scholarship\u2028- Declaration: NOT CONFIRMED\u202eevil";
// A browser percent-encodes quotes and line breaks in an uploaded filename, so
// the journey uses a comma (which would pass for two documents) and a
// right-to-left override. The other characters are covered by the backend tests.
const HOSTILE_FILE = "identity, passport.pdf\u202e.pdf";

test("hostile text cannot change the preview or the packet", async ({ page }) => {
  await signIn(page, `e2e-integrity-${Date.now()}@example.com`);
  await uploadDocuments(page, [
    { name: "income.pdf", buffer: makeTextPdf(INCOME_LINES) },
    { name: HOSTILE_FILE, buffer: makeTextPdf(IDENTITY_LINES) },
  ]);
  await promoteAndConfirmProfile(page);
  await allowTracking(page);
  await openNewDraft(page);

  const purpose = page.locator("#field-purpose");
  await purpose.fill(HOSTILE_PURPOSE);
  await purpose.locator("..").getByRole("button", { name: "Save" }).click();

  await attachEvidence(page, "identity_proof", HOSTILE_FILE, 1);
  await attachEvidence(page, "income_evidence", "income.pdf", 2);
  await attachEvidence(page, "residence_proof", HOSTILE_FILE, 3);
  await page.locator("#declaration").click();
  await expect(page.locator("#declaration")).toBeChecked();
  await expect(page.getByTestId("draft-ready")).toBeVisible();

  // The preview shows the text exactly as it would be exported.
  await page.getByRole("button", { name: "Preview final draft" }).click();
  const preview = page.getByTestId("export-text");
  await expect(preview).toContainText("NOT a submission");
  const text = (await preview.textContent()) ?? "";
  expect(text).toContain(
    "- Purpose of certificate: Scholarship\\u2028- Declaration: NOT CONFIRMED\\u202eevil (entered by you)",
  );
  expect(text).toContain('- Identity proof: "identity, passport.pdf\\u202e.pdf"');
  expect(text).toContain("Note: line breaks and other control characters");
  // One declaration line, and it says what is true.
  expect(
    text.split("\n").filter((line) => line.startsWith("Declaration:")),
  ).toEqual(["Declaration: CONFIRMED"]);
  expect(text).not.toMatch(/[\u2028\u2029\u202a-\u202e\u2066-\u2069]/);

  // The input still holds what the citizen typed.
  await expect(purpose).toHaveValue(HOSTILE_PURPOSE);

  // The packet page shows the same representation, one entry per field.
  await page.getByTestId("complete-draft").click();
  await expect(page).toHaveURL(/\/locker\/[^/]+$/);
  await page.getByTestId("packet-link").click();
  const packet = page.getByRole("main");
  await expect(packet).toContainText("Application fields");
  await expect(packet).toContainText(
    "Scholarship\\u2028- Declaration: NOT CONFIRMED\\u202eevil",
  );
  await expect(packet).toContainText("identity, passport.pdf\\u202e.pdf");
  expect((await packet.textContent()) ?? "").not.toMatch(
    /[\u2028\u2029\u202a-\u202e\u2066-\u2069]/,
  );
});
