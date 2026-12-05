import { expect, test, type Locator, type Page } from "@playwright/test";

import { IDENTITY_LINES, INCOME_LINES, makeTextPdf, signIn } from "./helpers";

// Q4: the journey half of D6. Every control is reached with Tab and activated
// with Enter or Space. The one exception is the operating system's file
// picker, which Playwright cannot drive; the test injects the chosen file into
// the labelled input and then continues with the keyboard.
async function resetFocus(page: Page) {
  await page.evaluate(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement) active.blur();
  });
}

async function tabTo(page: Page, target: Locator, max = 200) {
  for (let i = 0; i < max; i += 1) {
    await page.keyboard.press("Tab");
    if (await target.evaluate((el) => el === document.activeElement)) return;
  }
  throw new Error("target was not reachable with Tab");
}

test("a keyboard-only citizen completes upload, profile, draft and packet", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await signIn(page, `e2e-kb-journey-${Date.now()}@example.com`);

  // Completion now requires locker.tracking as well as preparation; grant it
  // from the keyboard before the draft is finished.
  await page.goto("/locker");
  const trackingConsent = page.getByRole("button", {
    name: "Allow application tracking",
  });
  await tabTo(page, trackingConsent);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("locker-empty")).toBeVisible();

  await page.goto("/vault");
  const vaultConsent = page.getByRole("button", {
    name: "Allow document processing",
  });
  await expect(vaultConsent).toBeVisible();
  await tabTo(page, vaultConsent);
  await page.keyboard.press("Enter");
  const fileInput = page.getByLabel("Document file");
  await expect(fileInput).toBeVisible();
  const upload = page.getByRole("button", { name: "Upload document" });
  for (const document of [
    { name: "income.pdf", lines: INCOME_LINES },
    { name: "identity.pdf", lines: IDENTITY_LINES },
  ]) {
    await fileInput.setInputFiles({
      name: document.name,
      mimeType: "application/pdf",
      buffer: makeTextPdf(document.lines),
    });
    await resetFocus(page);
    await tabTo(page, upload);
    await page.keyboard.press("Enter");
    await expect(
      page.getByTestId("document-row").filter({ hasText: document.name }),
    ).toContainText("Ready");
  }

  await page.goto("/profile");
  const profileConsent = page.getByRole("button", {
    name: "Allow profile storage",
  });
  await expect(profileConsent).toBeVisible();
  await tabTo(page, profileConsent);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("promote-section")).toBeVisible();
  await resetFocus(page);
  const useDocument = page
    .locator("li", { hasText: "income.pdf" })
    .getByRole("button", { name: "Use this document" });
  await tabTo(page, useDocument);
  await page.keyboard.press("Enter");
  await expect(
    page.getByTestId("profile-value").filter({ hasText: "Annual income" }),
  ).toContainText("120000");

  const confirm = page.getByRole("button", { name: "Confirm" });
  for (let guard = 0; guard < 10; guard += 1) {
    const remaining = await confirm.count();
    if (remaining === 0) break;
    await resetFocus(page);
    await tabTo(page, confirm.first());
    await page.keyboard.press("Enter");
    await expect(confirm).toHaveCount(remaining - 1);
  }
  await expect(confirm).toHaveCount(0);

  await page.goto("/applications");
  const applicationsConsent = page.getByRole("button", {
    name: "Allow application preparation",
  });
  await expect(applicationsConsent).toBeVisible();
  await tabTo(page, applicationsConsent);
  await page.keyboard.press("Enter");
  const picker = page.locator("#service-picker");
  await expect(picker).toBeVisible();
  await tabTo(page, picker);
  await page.keyboard.type("Income Certificate");
  await expect(picker).not.toHaveValue("");
  const start = page.getByRole("button", { name: "Start new application" });
  await tabTo(page, start);
  await page.keyboard.press("Enter");
  const draftLink = page.getByTestId("draft-row").getByRole("link");
  await expect(draftLink).toBeVisible();
  await tabTo(page, draftLink);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/applications\/[^/]+$/);

  const purpose = page.locator("#field-purpose");
  await tabTo(page, purpose);
  await page.keyboard.type("Scholarship application");
  const save = purpose.locator("..").getByRole("button", { name: "Save" });
  await tabTo(page, save);
  await page.keyboard.press("Enter");

  const evidence = [
    { group: "identity_proof", document: "identity.pdf" },
    { group: "income_evidence", document: "income.pdf" },
    { group: "residence_proof", document: "identity.pdf" },
  ];
  for (const [index, item] of evidence.entries()) {
    await resetFocus(page);
    const select = page.locator(`#attach-${item.group}`);
    await tabTo(page, select);
    await page.keyboard.type(item.document.replace(".pdf", ""));
    await expect(select.locator("option:checked")).toHaveText(item.document);
    const attach = select.locator("..").getByRole("button", { name: "Attach" });
    await tabTo(page, attach);
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("button", { name: "Remove" }),
    ).toHaveCount(index + 1);
  }

  const declaration = page.locator("#declaration");
  await resetFocus(page);
  await tabTo(page, declaration);
  await page.keyboard.press("Space");
  await expect(declaration).toBeChecked();
  await expect(page.getByTestId("draft-ready")).toBeVisible();
  const complete = page.getByTestId("complete-draft");
  await tabTo(page, complete);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/locker\/[^/]+$/);

  const packet = page.getByTestId("packet-link");
  await expect(packet).toBeVisible();
  await tabTo(page, packet);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("packet-print")).toBeVisible();
});
