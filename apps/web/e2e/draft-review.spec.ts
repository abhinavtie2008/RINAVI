import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

import {
  IDENTITY_LINES,
  INCOME_LINES,
  attachEvidence,
  makeTextPdf,
  openNewDraft,
  promoteAndConfirmProfile,
  signIn,
  uploadDocuments,
} from "./helpers";

const WCAG_TAGS = [
  "wcag2a",
  "wcag2aa",
  "wcag21a",
  "wcag21aa",
  "wcag22a",
  "wcag22aa",
];

async function expectNoAxeViolations(page: Page, state: string): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(
    results.violations.map((v) => `${state}: ${v.id} ${v.nodes.length}`),
  ).toEqual([]);
}

// Draft review: what a citizen sees while a draft is filled in, from an empty
// draft with profile storage off, to a reviewed draft filled from a confirmed
// profile. Synthetic SPECIMEN documents only.
test("a citizen sees the source of every value and what is left to do", async ({
  page,
}) => {
  await signIn(page, `e2e-draft-review-${Date.now()}@example.com`);
  await uploadDocuments(page, [
    { name: "income.pdf", buffer: makeTextPdf(INCOME_LINES) },
    { name: "identity.pdf", buffer: makeTextPdf(IDENTITY_LINES) },
  ]);

  // Profile storage has never been allowed: the draft starts empty, says why,
  // and lists everything that is missing.
  await openNewDraft(page);
  await expect(page).toHaveURL(/\/applications\/[^/]+$/);
  const draftUrl = page.url();
  await expect(page.getByTestId("prefill-status")).toContainText(
    "Profile storage is off",
  );
  const issues = page.getByTestId("draft-issues");
  await expect(issues).toContainText("Applicant name is required.");
  await expect(issues).toContainText("Identity proof needs a document.");
  await expect(issues).toContainText("The declaration is not confirmed.");
  await expect(page.getByTestId("draft-progress")).toContainText(
    "Details: 0 of 6 required fields complete",
  );
  await expect(page.getByTestId("draft-not-ready")).toBeVisible();
  await expectNoAxeViolations(page, "draft with open issues");

  // A problem in the list takes the keyboard straight to the field.
  await issues.getByRole("link", { name: "Applicant name is required." }).click();
  await expect(page.locator("#field-applicant_name")).toBeFocused();

  // A badly formed date is explained next to the field, and the typed value is
  // kept in the draft anyway so no work is lost.
  const dob = page.locator("#field-date_of_birth");
  await expect(dob).toHaveAccessibleDescription(/YYYY-MM-DD/);
  await dob.fill("12/03/1994");
  await dob.press("Enter");
  await expect(page.getByTestId("draft-notice")).toContainText(
    "Date of birth saved, but it still needs fixing",
  );
  await expect(page.locator("#row-date_of_birth")).toContainText(
    "not in the expected form",
  );
  await expect(dob).toHaveAttribute("aria-invalid", "true");
  // A real date that cannot be a date of birth is explained too.
  await dob.fill("2999-01-01");
  await dob.press("Enter");
  await expect(page.locator("#row-date_of_birth")).toContainText(
    "This date of birth is in the future",
  );
  await expect(issues).toContainText("Date of birth is in the future.");
  await dob.fill("1994-03-12");
  await dob.press("Enter");
  await expect(page.getByTestId("draft-notice")).toContainText(
    "Date of birth saved.",
  );
  await expect(page.locator("#field-date_of_birth")).toHaveAccessibleDescription(
    /Entered by you/,
  );

  // Typed but unsaved text is flagged, and one button saves everything.
  const purpose = page.locator("#field-purpose");
  await purpose.fill("Scholarship application");
  await expect(page.getByTestId("unsaved-note")).toContainText(
    "1 field has changes that are not saved yet",
  );
  await page.getByRole("button", { name: "Save all changes" }).click();
  await expect(page.getByTestId("draft-notice")).toContainText("Saved 1 change.");

  // Confirm a profile, then refresh: the fields are filled and marked as from
  // the profile, and the page says how many changed.
  await promoteAndConfirmProfile(page);
  await page.goto(draftUrl);
  await expect(page.getByTestId("prefill-status")).toContainText(
    "Profile pre-fill is on",
  );
  await page.getByRole("button", { name: "Refresh from profile" }).first().click();
  await expect(page.getByTestId("draft-notice")).toContainText(
    /Refreshed from your profile\. \d+ fields? updated\./,
  );
  await expect(page.locator("#field-applicant_name")).toHaveValue("Asha Devi");
  await expect(page.locator("#field-applicant_name")).toBeDisabled();
  await expect(page.locator("#field-applicant_name")).toHaveAccessibleDescription(
    /From your profile/,
  );
  await expect(page.locator("#field-purpose")).toHaveAccessibleDescription(
    /Entered by you/,
  );

  // Evidence and declaration, then the final review.
  await attachEvidence(page, "identity_proof", "identity.pdf", 1);
  await attachEvidence(page, "income_evidence", "income.pdf", 2);
  await attachEvidence(page, "residence_proof", "identity.pdf", 3);
  await page.locator("#declaration").click();
  await expect(page.locator("#declaration")).toBeChecked();

  const review = page.getByTestId("final-review");
  await expect(review).toContainText("Asha Devi (from your profile)");
  await expect(review).toContainText("Scholarship application (entered by you)");
  await expect(review).toContainText("Income evidence");
  await expect(review).toContainText("income.pdf");
  await expect(review).toContainText("Declaration");
  await expect(review).toContainText("does not submit this application");
  await expect(page.getByTestId("draft-ready")).toBeVisible();
  await expectNoAxeViolations(page, "ready to finish");

  await page.getByRole("button", { name: "Preview final draft" }).click();
  await expect(page.getByTestId("export-text")).toContainText("Asha Devi (profile)");
  await expect(page.getByTestId("export-text")).toContainText(
    "Scholarship application (entered by you)",
  );
});

// Withdrawing profile storage after a draft was filled from it must not strand
// the draft: the citizen can clear a locked value and enter it themselves.
test("a draft filled from the profile can still be finished after profile storage is withdrawn", async ({
  page,
}) => {
  await signIn(page, `e2e-draft-withdraw-${Date.now()}@example.com`);
  await uploadDocuments(page, [
    { name: "income.pdf", buffer: makeTextPdf(INCOME_LINES) },
  ]);
  await promoteAndConfirmProfile(page);
  await openNewDraft(page);
  await expect(page).toHaveURL(/\/applications\/[^/]+$/);
  const draftUrl = page.url();
  await expect(page.locator("#field-applicant_name")).toHaveValue("Asha Devi");

  await page.goto("/consent");
  page.once("dialog", (dialog) => void dialog.accept());
  await page
    .getByTestId("consent-profile.storage")
    .getByRole("button", { name: "Withdraw" })
    .click();
  await expect(page.getByTestId("consent-profile.storage")).toContainText(
    "Withdrawn on",
  );

  await page.goto(draftUrl);
  await expect(page.getByTestId("prefill-status")).toContainText(
    "Profile storage is off",
  );
  const clear = page.getByRole("button", {
    name: "Clear and enter it myself: Applicant name",
  });
  await expect(clear).toBeVisible();
  await expectNoAxeViolations(page, "profile storage withdrawn");
  await clear.click();
  await expect(page.getByTestId("draft-notice")).toContainText(
    "Applicant name cleared. Enter it yourself below.",
  );
  const input = page.locator("#field-applicant_name");
  await expect(input).toBeEnabled();
  await expect(input).toBeFocused();
  await input.fill("Asha Devi");
  await input.press("Enter");
  await expect(page.getByTestId("draft-notice")).toContainText(
    "Applicant name saved.",
  );
  await expect(page.locator("#row-applicant_name")).toContainText("Entered by you");
});

// A citizen can use their own value instead of one filled from the profile.
// The choice is explicit, is named in the final review and the export, survives
// a refresh from the profile, and can be undone.
test("a citizen can use their own value instead of a profile-filled one", async ({
  page,
}) => {
  await signIn(page, `e2e-draft-override-${Date.now()}@example.com`);
  await uploadDocuments(page, [
    { name: "income.pdf", buffer: makeTextPdf(INCOME_LINES) },
  ]);
  await promoteAndConfirmProfile(page);
  await openNewDraft(page);
  await expect(page).toHaveURL(/\/applications\/[^/]+$/);

  const input = page.locator("#field-applicant_name");
  await expect(input).toHaveValue("Asha Devi");
  await expect(input).toBeDisabled();
  await expectNoAxeViolations(page, "profile-filled draft with override offered");

  // Unlock it. Nothing is saved until the citizen saves.
  await page
    .getByRole("button", { name: "Use my own value instead: Applicant name" })
    .click();
  await expect(input).toBeEnabled();
  await expect(input).toBeFocused();
  await expectNoAxeViolations(page, "override being typed");

  // The same value as the profile is refused with a reason.
  await page.getByRole("button", { name: "Save Applicant name" }).click();
  await expect(page.getByTestId("draft-error")).toContainText(
    "same as your profile value",
  );

  // Cancel puts it back.
  await page.getByRole("button", { name: "Cancel: Applicant name" }).click();
  await expect(input).toBeDisabled();
  await expect(input).toHaveValue("Asha Devi");

  // Keep an own value.
  await page
    .getByRole("button", { name: "Use my own value instead: Applicant name" })
    .click();
  await input.fill("Asha D. Devi");
  await input.press("Enter");
  await expect(page.getByTestId("draft-notice")).toContainText(
    "Applicant name saved with your own value instead of your profile's.",
  );
  await expect(page.locator("#row-applicant_name")).toContainText(
    "Entered by you, instead of your profile",
  );
  await expect(page.locator("#row-applicant_name")).toContainText(
    'Your confirmed profile says "Asha Devi"',
  );
  await expect(page.getByTestId("draft-issues")).not.toContainText(
    "Applicant name",
  );
  // The name differs from the profile's, so the official page's reminder is
  // shown, with its source. It does not count as something to fix.
  await expect(page.getByTestId("field-advisory")).toContainText(
    "Worth checking",
  );
  await expect(page.getByTestId("field-advisory")).toContainText(
    "should match the name on the Aadhaar card",
  );
  await expect(page.getByTestId("draft-advisories")).toContainText(
    "Worth a second look (1)",
  );
  await expectNoAxeViolations(page, "advisory shown");
  await expect(page.getByTestId("final-review")).toContainText(
    "Asha D. Devi (entered by you, instead of your profile)",
  );
  await expectNoAxeViolations(page, "own value kept");

  // Refresh from the profile does not take it back.
  await page.getByRole("button", { name: "Refresh from profile" }).first().click();
  await expect(page.getByTestId("draft-notice")).toContainText("Refreshed");
  await expect(input).toHaveValue("Asha D. Devi");

  // It is saved on the server, not only on this page.
  await page.reload();
  await expect(input).toHaveValue("Asha D. Devi");

  // Going back to the profile value.
  await page
    .getByRole("button", { name: "Use profile value: Applicant name" })
    .click();
  await expect(page.getByTestId("draft-notice")).toContainText(
    "Applicant name now uses your confirmed profile value.",
  );
  await expect(input).toHaveValue("Asha Devi");
  await expect(input).toBeDisabled();
  await expect(page.locator("#row-applicant_name")).toContainText(
    "From your profile",
  );
  await expect(page.getByTestId("field-advisory")).toHaveCount(0);
});
