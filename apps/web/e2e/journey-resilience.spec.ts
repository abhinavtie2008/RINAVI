import { expect, test } from "@playwright/test";

import {
  INCOME_LINES,
  makeTextPdf,
  openNewDraft,
  signIn,
  uploadDocuments,
} from "./helpers";

const API_URL = process.env.RINAVI_API_URL ?? "http://localhost:8000";

// Q3/1A: a draft id is a capability in the URL, not proof of ownership. The
// second account must get a not-found response and no draft content.
test("a draft URL from one account is not readable by another", async ({
  browser,
}) => {
  const contextA = await browser.newContext();
  const pageA = await contextA.newPage();
  await signIn(pageA, `e2e-owner-a-${Date.now()}@example.com`);
  await openNewDraft(pageA);
  await expect(pageA.getByTestId("submission-notice")).toBeVisible();

  const draftUrl = pageA.url();
  const draftId = draftUrl.split("/").at(-1);
  expect(draftId).toBeTruthy();
  await expect(pageA.getByTestId("draft-error")).toHaveCount(0);

  const contextB = await browser.newContext();
  const pageB = await contextB.newPage();
  await signIn(pageB, `e2e-owner-b-${Date.now()}@example.com`);
  // Grant application-preparation consent in B. Without it the API answers 403
  // before it can distinguish "not yours" from "not found".
  await openNewDraft(pageB);

  const apiResponse = await pageB.request.get(
    `${API_URL}/api/v1/applications/drafts/${draftId}`,
  );
  expect(apiResponse.status()).toBe(404);

  await pageB.goto(draftUrl);
  await expect(pageB.getByTestId("draft-error")).toContainText(
    "Could not load the draft.",
  );
  await expect(pageB.getByText("Income Certificate (Delhi)")).toHaveCount(0);

  await contextA.close();
  await contextB.close();
});

// Q3/1A: a transient API failure must be visible and recoverable without a
// reload. The first promotion attempt fails; the second uses the real route.
test("a failed profile promotion can be retried without losing the page", async ({
  page,
}) => {
  const email = `e2e-retry-${Date.now()}@example.com`;
  await signIn(page, email);
  await uploadDocuments(page, [
    { name: "income.pdf", buffer: makeTextPdf(INCOME_LINES) },
  ]);

  let failNextPromotion = true;
  await page.route("**/api/v1/profile/values/promote", async (route) => {
    if (!failNextPromotion) {
      await route.continue();
      return;
    }
    failNextPromotion = false;
    await route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ detail: "temporary failure" }),
    });
  });

  await page.goto("/profile");
  await page.getByRole("button", { name: "Allow profile storage" }).click();
  await expect(page.getByTestId("promote-section")).toBeVisible();

  const promote = page
    .locator("li", { hasText: "income.pdf" })
    .getByRole("button", { name: "Use this document" });

  await promote.click();
  await expect(page.getByTestId("profile-error")).toContainText(
    "Could not add values from that document.",
  );
  await expect(page.getByTestId("profile-error")).toHaveAttribute(
    "role",
    "alert",
  );

  await promote.click();
  await expect(
    page.getByTestId("profile-value").filter({ hasText: "Annual income" }),
  ).toContainText("120000");
  await expect(page.getByTestId("profile-error")).toHaveCount(0);
});
