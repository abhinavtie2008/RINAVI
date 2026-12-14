import { expect, test, type Page, type Route } from "@playwright/test";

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

// 1B: a drop in the API must be visible, announced and recoverable while the
// app shell is already loaded. A cold load with no network at all is a
// different capability (an offline shell) and is not claimed here.

const INCOME_DOCUMENT = { name: "income.pdf", buffer: makeTextPdf(INCOME_LINES) };
const IDENTITY_DOCUMENT = {
  name: "identity.pdf",
  buffer: makeTextPdf(IDENTITY_LINES),
};

async function uploadForOfflineTest(page: Page, name: string) {
  await page.getByLabel("Document file").setInputFiles({
    name,
    mimeType: "application/pdf",
    buffer: makeTextPdf(INCOME_LINES),
  });
  await page.getByRole("button", { name: "Upload document" }).click();
}

/** Runs the whole synthetic journey so a frozen packet exists to load. */
async function completeCase(page: Page): Promise<string> {
  await allowTracking(page);
  await openNewDraft(page);

  const purpose = page.locator("#field-purpose");
  await purpose.fill("Scholarship application");
  await purpose.locator("..").getByRole("button", { name: "Save" }).click();

  await attachEvidence(page, "identity_proof", "identity.pdf", 1);
  await attachEvidence(page, "income_evidence", "income.pdf", 2);
  await attachEvidence(page, "residence_proof", "identity.pdf", 3);

  await page.locator("#declaration").click();
  await expect(page.locator("#declaration")).toBeChecked();
  await page.getByTestId("complete-draft").click();
  await expect(page).toHaveURL(/\/locker\/[^/]+$/);

  const caseId = page.url().split("/").at(-1);
  if (!caseId) {
    throw new Error("the completed draft did not produce a case id");
  }
  return caseId;
}

// An aborted upload must not look like a success or a blank page, and the
// same page must be able to send the file again once the API is back.
test("a failed upload shows an alert and can be retried without a reload", async ({
  page,
}) => {
  await signIn(page, `e2e-offline-upload-${Date.now()}@example.com`);
  await page.goto("/vault");
  await page
    .getByRole("button", { name: "Allow document processing" })
    .click();
  await expect(page.getByLabel("Document file")).toBeVisible();

  let apiReachable = false;
  await page.route("**/api/v1/vault/documents", async (route) => {
    if (apiReachable || route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    await route.abort("failed");
  });

  await uploadForOfflineTest(page, "income.pdf");

  const error = page.getByTestId("vault-error");
  await expect(error).toContainText("Could not reach RINAVI.");
  await expect(error).toHaveAttribute("role", "alert");
  // No false success and nothing stored: the row and notice are the states a
  // citizen would read as "it worked".
  await expect(page.getByTestId("vault-notice")).toHaveCount(0);
  await expect(page.getByTestId("document-row")).toHaveCount(0);

  apiReachable = true;
  await uploadForOfflineTest(page, "income.pdf");
  await expect(
    page.getByTestId("document-row").filter({ hasText: "income.pdf" }),
  ).toContainText("Ready");
  await expect(error).toHaveCount(0);
});

// A vault that cannot be loaded must not look empty or ask for consent again,
// and its Try again button must bring the real list back once the API returns.
test("a vault that cannot be loaded offers Try again and recovers", async ({
  page,
}) => {
  await signIn(page, `e2e-offline-vault-${Date.now()}@example.com`);
  await page.goto("/vault");
  await page
    .getByRole("button", { name: "Allow document processing" })
    .click();
  await expect(page.getByLabel("Document file")).toBeVisible();

  let apiReachable = false;
  await page.route("**/api/v1/vault/documents", async (route) => {
    if (apiReachable) {
      await route.continue();
      return;
    }
    await route.abort("failed");
  });

  await page.reload();
  const error = page.getByTestId("vault-error");
  await expect(error).toContainText("Could not load your vault.");
  await expect(error).toHaveAttribute("role", "alert");
  await expect(page.getByTestId("vault-empty")).toHaveCount(0);
  await expect(page.getByTestId("consent-gate")).toHaveCount(0);

  apiReachable = true;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByLabel("Document file")).toBeVisible();
  await expect(error).toHaveCount(0);
});

// The packet is a frozen copy, so a failed load must not show a partial one,
// and the real packet must come back on the next load.
test("a packet that cannot be loaded says so and loads once the API returns", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await signIn(page, `e2e-offline-packet-${Date.now()}@example.com`);
  await uploadDocuments(page, [INCOME_DOCUMENT, IDENTITY_DOCUMENT]);
  await promoteAndConfirmProfile(page);
  const caseId = await completeCase(page);

  let apiReachable = false;
  await page.route(`**/api/v1/locker/cases/${caseId}`, async (route) => {
    if (apiReachable) {
      await route.continue();
      return;
    }
    await route.abort("failed");
  });

  await page.goto(`/locker/${caseId}/packet`);
  const error = page.getByTestId("packet-error");
  await expect(error).toContainText("Could not load the packet.");
  await expect(error).toHaveAttribute("role", "alert");
  await expect(page.getByTestId("packet-print")).toHaveCount(0);

  apiReachable = true;
  await page.reload();
  await expect(page.getByTestId("packet-print")).toBeVisible();
  await expect(page.getByTestId("packet-error")).toHaveCount(0);
  // The frozen copy is intact and still carries the Assist-only boundary.
  await expect(
    page.getByText("RINAVI does not submit applications").first(),
  ).toBeVisible();
});

// A draft that fails to load must not silently drop to an empty form, and
// work already saved must still be there after the API returns.
test("a draft that cannot be loaded keeps its saved work for the retry", async ({
  page,
}) => {
  await signIn(page, `e2e-offline-draft-${Date.now()}@example.com`);
  await openNewDraft(page);
  // openNewDraft clicks the link and returns; wait for the client-side
  // navigation to commit before the URL is used as the reload target.
  await expect(page).toHaveURL(/\/applications\/[^/]+$/);
  const draftUrl = page.url();

  const purpose = page.locator("#field-purpose");
  await purpose.fill("Scholarship application");
  await purpose.locator("..").getByRole("button", { name: "Save" }).click();

  let apiReachable = false;
  await page.route("**/api/v1/applications/drafts/*", async (route) => {
    if (apiReachable) {
      await route.continue();
      return;
    }
    await route.abort("failed");
  });

  await page.goto(draftUrl);
  const error = page.getByTestId("draft-error");
  await expect(error).toContainText("Could not load the draft.");
  await expect(error).toHaveAttribute("role", "alert");
  await expect(page.locator("#field-purpose")).toHaveCount(0);

  apiReachable = true;
  await page.reload();
  await expect(page.locator("#field-purpose")).toHaveValue(
    "Scholarship application",
  );
  await expect(page.getByTestId("draft-error")).toHaveCount(0);
});

// The client aborts at 30 s (src/lib/api.ts); what this adds is that the wait
// ends in a plain-language alert rather than a spinner or a raw AbortError.
test("a request that never answers times out in plain language", async ({
  page,
}) => {
  test.setTimeout(150_000);
  await signIn(page, `e2e-offline-timeout-${Date.now()}@example.com`);
  await page.goto("/vault");
  await page
    .getByRole("button", { name: "Allow document processing" })
    .click();
  await expect(page.getByLabel("Document file")).toBeVisible();

  // Never answered: only the client's own 30 s timeout can end this request.
  let pending: Route | undefined;
  await page.route("**/api/v1/vault/documents", async (route) => {
    pending = route;
    await new Promise<void>(() => {});
  });

  await page.reload();
  const error = page.getByTestId("vault-error");
  await expect(error).toContainText(
    "Could not load your vault. Check your connection, then try again.",
    { timeout: 60_000 },
  );
  await expect(error).toHaveAttribute("role", "alert");
  await expect(page.getByTestId("vault-loading")).toHaveCount(0);
  await expect(page.getByTestId("document-row")).toHaveCount(0);
  // A failed load is not an empty vault and not a missing consent.
  await expect(page.getByTestId("vault-empty")).toHaveCount(0);
  await expect(page.getByTestId("consent-gate")).toHaveCount(0);

  // Release the request so the context can close cleanly on a slow runner.
  await pending?.abort().catch(() => {});
});
