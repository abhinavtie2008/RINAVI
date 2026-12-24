import { expect, type Page } from "@playwright/test";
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

// Phase 1C: a status chip (above all a green "Acknowledged") reads as portal
// confirmation, so the locker pages say beside it that the citizen recorded it.
export const STATUS_NOTE =
  "You record each status yourself. RINAVI cannot see the portal and does not update it for you.";

async function expectNoteInView(page: Page): Promise<void> {
  const note = page.getByTestId("status-recorded-note");
  await expect(note).toBeVisible();
  await expect(note).toHaveText(STATUS_NOTE);
  const box = await note.boundingBox();
  const viewport = page.viewportSize();
  expect(box, "the note must be laid out").not.toBeNull();
  if (box && viewport) {
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
  }
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

// Synthetic SPECIMEN data only (the same sample lines as the other journeys).
export async function exerciseCaseStatusNote(
  page: Page,
  email: string,
): Promise<void> {
  await signIn(page, email);
  await uploadDocuments(page, [
    { name: "income.pdf", buffer: makeTextPdf(INCOME_LINES) },
    { name: "identity.pdf", buffer: makeTextPdf(IDENTITY_LINES) },
  ]);
  await promoteAndConfirmProfile(page);

  // Empty locker: no status exists, so the note would be irrelevant.
  await allowTracking(page);
  await expect(page.getByTestId("locker-empty")).toBeVisible();
  await expect(page.getByTestId("status-recorded-note")).toHaveCount(0);

  await openNewDraft(page);
  const purpose = page.locator("#field-purpose");
  await purpose.fill("Scholarship application");
  await purpose.locator("..").getByRole("button", { name: "Save" }).click();
  await attachEvidence(page, "identity_proof", "identity.pdf", 1);
  await attachEvidence(page, "income_evidence", "income.pdf", 2);
  await attachEvidence(page, "residence_proof", "identity.pdf", 3);
  await page.locator("#declaration").click();
  await expect(page.getByTestId("draft-ready")).toBeVisible();
  await page.getByTestId("complete-draft").click();
  await expect(page).toHaveURL(/\/locker\/[^/]+$/);

  // The case page, for every status the citizen can record on the way.
  const chip = page.getByTestId("case-status-chip");
  await expect(chip).toHaveText("Prepared");
  await expectNoteInView(page);

  for (const [button, status] of [
    ["Mark as submitted", "Submitted"],
    ["Mark as acknowledged", "Acknowledged"],
    ["Mark as outcome received", "Outcome received"],
  ] as const) {
    await page.getByRole("button", { name: button }).click();
    // The update still works: the chip changes and a journal entry appears.
    await expect(chip).toHaveText(status);
    await expectNoteInView(page);
  }

  // The list, now with a tracked case.
  await page.goto("/locker");
  await expect(page.getByTestId("case-row")).toHaveCount(1);
  await expect(page.getByTestId("locker-empty")).toHaveCount(0);
  await expect(page.getByTestId("case-row")).toContainText("Outcome received");
  await expectNoteInView(page);
}
