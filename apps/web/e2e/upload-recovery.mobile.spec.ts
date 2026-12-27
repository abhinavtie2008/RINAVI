import { expect, test, type Page } from "@playwright/test";

import { INCOME_LINES, makeTextPdf, signIn } from "./helpers";

// 390px layouts for the G8 follow-up messages: the new, longer texts must wrap
// inside the viewport, not push the page sideways, and the controls around them
// must stay tappable. Synthetic data only. Real backend; the one intercepted
// request is marked.

const MIN_TAP_TARGET_PX = 24;
const INCOME = { name: "income.pdf", buffer: makeTextPdf(INCOME_LINES) };

async function openVault(page: Page, label: string): Promise<void> {
  await signIn(page, `e2e-${label}-${Date.now()}@example.com`);
  await page.goto("/vault");
  await page.getByRole("button", { name: "Allow document processing" }).click();
  await expect(page.getByLabel("Document file")).toBeVisible();
}

async function assertFits(page: Page, testId: string): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);

  const box = await page.getByTestId(testId).boundingBox();
  const viewport = page.viewportSize();
  expect(box).not.toBeNull();
  expect(viewport?.width).toBe(390);
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
}

async function assertTappable(page: Page, name: string): Promise<void> {
  const box = await page.getByRole("button", { name }).first().boundingBox();
  expect(box).not.toBeNull();
  expect(box!.width).toBeGreaterThanOrEqual(MIN_TAP_TARGET_PX);
  expect(box!.height).toBeGreaterThanOrEqual(MIN_TAP_TARGET_PX);
}

test("at 390px the empty-file message fits and the page recovers", async ({ page }) => {
  await openVault(page, "m-empty");

  await page.getByLabel("Document file").setInputFiles({
    name: "empty.txt",
    mimeType: "text/plain",
    buffer: Buffer.alloc(0),
  });
  await assertTappable(page, "Upload document");
  await page.getByRole("button", { name: "Upload document" }).tap();

  const error = page.getByTestId("vault-error");
  await expect(error).toContainText("That file is empty");
  await expect(error).toBeInViewport();
  await assertFits(page, "vault-error");

  await page.getByLabel("Document file").setInputFiles({
    name: "certificate.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Applicant Name: Asha Devi\n"),
  });
  await page.getByRole("button", { name: "Upload document" }).tap();
  await expect(page.getByTestId("document-row")).toContainText("Ready");
  await expect(error).toHaveCount(0);
});

test("at 390px the unconfirmed-upload message fits beside the refreshed list", async ({
  page,
}) => {
  await openVault(page, "m-lost");

  // Mocked reply loss: stored by the backend, response dropped.
  let intercepted = false;
  await page.route("**/api/v1/vault/documents", async (route) => {
    if (route.request().method() !== "POST" || intercepted) {
      await route.continue();
      return;
    }
    intercepted = true;
    await route.fetch();
    await route.abort("connectionreset");
  });
  await page.getByLabel("Document file").setInputFiles({
    name: INCOME.name,
    mimeType: "application/pdf",
    buffer: INCOME.buffer,
  });
  await page.getByRole("button", { name: "Upload document" }).tap();

  const error = page.getByTestId("vault-error");
  await expect(error).toContainText("Check your document list before trying again");
  await expect(page.getByTestId("document-row")).toHaveCount(1);
  await expect(error).toBeInViewport();
  await assertFits(page, "vault-error");
  await assertTappable(page, "Delete");
});

test("at 390px the delete confirmation can be accepted by touch and the profile values stay reachable", async ({
  page,
}) => {
  await openVault(page, "m-delete");
  await page.getByLabel("Document file").setInputFiles({
    name: "certificate.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Applicant Name: Asha Devi\nAnnual Income: Rs. 1,20,000\n"),
  });
  await page.getByRole("button", { name: "Upload document" }).tap();
  await expect(page.getByTestId("document-row")).toContainText("Ready");
  await assertTappable(page, "Delete");

  let message = "";
  page.once("dialog", async (dialog) => {
    message = dialog.message();
    await dialog.accept();
  });
  await page.getByRole("button", { name: "Delete" }).tap();
  await expect(page.getByTestId("vault-empty")).toBeVisible();
  expect(message).toContain('marked "Needs re-check"');
  await assertFits(page, "vault-empty");
});
