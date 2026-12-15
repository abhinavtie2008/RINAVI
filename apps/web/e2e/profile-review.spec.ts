import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

import { INCOME_LINES, makeTextPdf, signIn, uploadDocuments } from "./helpers";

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

// Profile review: what a citizen sees and can do with values read from a
// document, from first promotion to a deleted source. Uses a synthetic
// SPECIMEN income document only.
test("a citizen reviews, rejects, corrects and re-checks profile values", async ({
  page,
}) => {
  const email = `e2e-profile-review-${Date.now()}@example.com`;
  await signIn(page, email);
  await uploadDocuments(page, [
    { name: "income.pdf", buffer: makeTextPdf(INCOME_LINES) },
  ]);

  await page.goto("/profile");
  await page.getByRole("button", { name: "Allow profile storage" }).click();

  // Before anything is read: an explanation, not a blank list.
  await expect(page.getByTestId("profile-empty")).toContainText(
    "No profile values yet",
  );
  await expect(page.getByTestId("profile-guide")).toContainText(
    "Only confirmed values pre-fill your application drafts",
  );

  await page
    .locator("li", { hasText: "income.pdf" })
    .getByRole("button", { name: "Use this document" })
    .click();

  const notice = page.getByTestId("profile-notice");
  await expect(notice).toContainText("marked Needs review until you confirm");
  await expect(page.getByTestId("profile-summary")).toContainText(
    "need review",
  );
  const rows = page.getByTestId("profile-value");
  const addressRow = rows.filter({ hasText: "Address" });
  await expect(addressRow).toContainText("Read from income.pdf");
  await expectNoAxeViolations(page, "needs review");

  // Reject a value: it disappears and is listed as missing.
  await addressRow.getByRole("button", { name: "Reject" }).click();
  await expect(addressRow).toHaveCount(0);
  await expect(page.getByTestId("profile-notice")).toContainText(
    "Address rejected and removed",
  );
  await expect(page.getByTestId("profile-missing")).toContainText("Address");

  // An empty correction is explained and nothing is sent.
  const incomeRow = rows.filter({ hasText: "Annual income" });
  await incomeRow.getByRole("button", { name: "Correct" }).click();
  const input = page.getByLabel("Correct Annual income");
  await expect(input).toBeFocused();
  await input.fill("");
  await incomeRow.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Enter a value" })).toBeVisible();
  await expect(input).toHaveAttribute("aria-invalid", "true");
  await expectNoAxeViolations(page, "correction error");

  // Escape cancels and returns to the row's button.
  await page.keyboard.press("Escape");
  await expect(input).toHaveCount(0);
  await expect(
    incomeRow.getByRole("button", { name: "Correct" }),
  ).toBeFocused();

  // Confirm everything left, then delete the source document.
  const confirm = page.getByRole("button", { name: "Confirm" });
  for (let guard = 0; guard < 10; guard += 1) {
    const remaining = await confirm.count();
    if (remaining === 0) {
      break;
    }
    await confirm.first().click();
    await expect(confirm).toHaveCount(remaining - 1);
  }
  await expect(page.getByTestId("profile-summary")).toContainText("confirmed");

  await page.goto("/vault");
  page.once("dialog", (dialog) => void dialog.accept());
  await page
    .getByTestId("document-row")
    .filter({ hasText: "income.pdf" })
    .getByRole("button", { name: "Delete" })
    .click();
  await expect(page.getByTestId("document-row")).toHaveCount(0);

  // Deleted source: the value is marked stale and the page says why.
  await page.goto("/profile");
  const nameRow = rows.filter({ hasText: "Full name" });
  await expect(nameRow).toContainText("Needs re-check");
  await expect(nameRow.getByTestId("stale-explanation")).toContainText(
    "was deleted",
  );
  await expect(nameRow.getByTestId("stale-explanation")).toContainText(
    "Drafts do not use it",
  );
  await expect(nameRow.getByRole("button", { name: "Confirm" })).toHaveCount(0);
  await expectNoAxeViolations(page, "stale");

  // Re-check and save keeps it as the citizen's own value.
  await nameRow.getByRole("button", { name: "Re-check and save" }).click();
  await page.getByLabel("Correct Full name").fill("Asha Devi");
  await nameRow.getByRole("button", { name: "Save", exact: true }).click();
  await expect(nameRow).toContainText("Confirmed");
  await expect(nameRow.getByTestId("stale-explanation")).toHaveCount(0);
});
