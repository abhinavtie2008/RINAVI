import { readFileSync } from "node:fs";

import { expect, test } from "@playwright/test";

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

// The page talks to the API on its own origin (apps/web/src/lib/api.ts); the
// HTTP requests in the export-limit journey reuse the session cookie the page
// already signed in with.
const API_URL = process.env.RINAVI_API_URL ?? "http://localhost:8000";

test("a citizen prepares a complete packet through the web app", async ({
  page,
}) => {
  const email = `e2e-${Date.now()}@example.com`;

  await signIn(page, email);
  await uploadDocuments(page, [
    { name: "income.pdf", buffer: makeTextPdf(INCOME_LINES) },
    { name: "identity.pdf", buffer: makeTextPdf(IDENTITY_LINES) },
  ]);
  await promoteAndConfirmProfile(page);
  await openNewDraft(page);

  // The Assist-only boundary is on the draft itself, before any work.
  await expect(page.getByTestId("submission-notice")).toContainText(
    "RINAVI prepares this draft for your review only",
  );

  const purpose = page.locator("#field-purpose");
  await purpose.fill("Scholarship application");
  await purpose
    .locator("..")
    .getByRole("button", { name: "Save" })
    .click();

  // residence_proof accepts residence and identity documents (an Aadhaar line
  // carries the address), but not an income-only document.
  await attachEvidence(page, "identity_proof", "identity.pdf", 1);
  await attachEvidence(page, "income_evidence", "income.pdf", 2);
  await attachEvidence(page, "residence_proof", "identity.pdf", 3);

  // The checkbox is controlled: it flips only after the declaration request
  // succeeds, so click and then poll rather than assert synchronously.
  await page.locator("#declaration").click();
  await expect(page.locator("#declaration")).toBeChecked();
  await expect(page.getByTestId("draft-ready")).toBeVisible();

  await page.getByRole("button", { name: "Preview final draft" }).click();
  await expect(page.getByTestId("export-text")).toContainText(
    "NOT a submission",
  );
  await expect(page.getByTestId("export-text")).toContainText("Asha Devi");
});

// Item 102: the controls the privacy notice promises. The export is checked by
// reading the downloaded file, because the promise is about its contents, not
// about a button having been clicked.
test("a citizen downloads their account record and deletes the account", async ({
  page,
}) => {
  const email = `e2e-account-${Date.now()}@example.com`;

  await signIn(page, email);
  await uploadDocuments(page, [
    { name: "income.pdf", buffer: makeTextPdf(INCOME_LINES) },
  ]);

  await page.goto("/account");
  await expect(page.getByTestId("account-user")).toContainText(email);

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page
      .getByRole("button", { name: "Download account record and permissions" })
      .click(),
  ]);
  expect(download.suggestedFilename()).toBe("rinavi-account-export.json");
  const path = await download.path();
  if (!path) {
    throw new Error("the export was not saved to disk");
  }
  const exported = JSON.parse(readFileSync(path, "utf8"));
  expect(exported.user.email).toBe(email);
  // Exactly today's server contract: { user, consent_records }. Documents and
  // profile values are absent until item 20 lands; this assertion is what will
  // fail when the export grows, so update it in that PR.
  expect(Object.keys(exported).sort()).toEqual(["consent_records", "user"]);
  expect(
    exported.consent_records.map((record: { purpose: string }) => record.purpose),
  ).toContain("documents.processing");

  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Delete my account" }).click();
  await expect(page).toHaveURL(/\/$/);

  // The session went with the account: the sign-in form is back.
  await expect(page.getByLabel("Email")).toBeVisible();

  // Signing in again creates a new account; the old documents are not there.
  await signIn(page, email);
  await page.goto("/vault");
  await expect(
    page.getByRole("button", { name: "Allow document processing" }),
  ).toBeVisible();
  await expect(page.getByTestId("document-row")).toHaveCount(0);
});

// Q1.1: Purpose-scoped consent gates block each surface until explicitly granted,
// and granting one purpose does not unlock the others.
test("consent gates isolate document processing from profile and application preparation", async ({
  page,
}) => {
  const email = `e2e-consent-${Date.now()}@example.com`;
  await signIn(page, email);

  await page.goto("/vault");
  await expect(page.getByTestId("consent-gate")).toContainText(
    "RINAVI processes your documents only after you allow it",
  );
  await expect(
    page.getByRole("button", { name: "Allow document processing" }),
  ).toBeVisible();
  await expect(page.getByLabel("Document file")).toHaveCount(0);

  await page.goto("/profile");
  await expect(page.getByTestId("profile-consent-gate")).toContainText(
    "Your profile is stored only after you allow it",
  );
  await expect(
    page.getByRole("button", { name: "Allow profile storage" }),
  ).toBeVisible();
  await expect(page.getByTestId("promote-section")).toHaveCount(0);

  await page.goto("/applications");
  await expect(page.getByTestId("consent-gate")).toContainText(
    "RINAVI prepares application drafts only after you allow it",
  );
  await expect(
    page.getByRole("button", { name: "Allow application preparation" }),
  ).toBeVisible();
  await expect(page.locator("#service-picker")).toHaveCount(0);

  // Granting document processing unlocks /vault only.
  await page.goto("/vault");
  await page
    .getByRole("button", { name: "Allow document processing" })
    .click();
  await expect(page.getByLabel("Document file")).toBeVisible();

  await page.goto("/profile");
  await expect(page.getByTestId("profile-consent-gate")).toBeVisible();
  await expect(page.getByTestId("promote-section")).toHaveCount(0);

  await page.goto("/applications");
  await expect(page.getByTestId("consent-gate")).toBeVisible();
  await expect(page.locator("#service-picker")).toHaveCount(0);
});

// Q1.2 (Item 85): A citizen-corrected value survives deletion of its source
// document, while untouched values sourced only from that document are marked
// for re-check rather than silently kept.
test("a corrected profile value survives source deletion while unedited source values are marked for re-check", async ({
  page,
}) => {
  const email = `e2e-correction-${Date.now()}@example.com`;
  await signIn(page, email);
  await uploadDocuments(page, [
    { name: "income.pdf", buffer: makeTextPdf(INCOME_LINES) },
  ]);

  await page.goto("/profile");
  await page.getByRole("button", { name: "Allow profile storage" }).click();
  await expect(page.getByTestId("promote-section")).toBeVisible();

  await page
    .locator("li", { hasText: "income.pdf" })
    .getByRole("button", { name: "Use this document" })
    .click();

  const incomeRow = page
    .getByTestId("profile-value")
    .filter({ hasText: "Annual income" });
  const nameRow = page
    .getByTestId("profile-value")
    .filter({ hasText: "Full name" });

  await expect(incomeRow).toContainText("120000");
  await expect(nameRow).toContainText("Asha Devi");

  await incomeRow.getByRole("button", { name: "Correct" }).click();
  await page.getByLabel("Correct Annual income").fill("150000");
  await incomeRow.getByRole("button", { name: "Save" }).click();

  await expect(incomeRow).toContainText("150000");
  await expect(incomeRow).toContainText("Confirmed");

  await page.goto("/vault");
  page.once("dialog", (dialog) => void dialog.accept());
  await page
    .getByTestId("document-row")
    .filter({ hasText: "income.pdf" })
    .getByRole("button", { name: "Delete" })
    .click();
  await expect(page.getByTestId("document-row")).toHaveCount(0);

  await page.goto("/profile");
  await expect(incomeRow).toContainText("150000");
  await expect(incomeRow).toContainText("Confirmed");
  await expect(incomeRow).not.toContainText("Needs re-check");

  await expect(nameRow).toContainText("Asha Devi");
  await expect(nameRow).toContainText("Needs re-check");
});

// Q1.3: Withdrawing consent then deleting the account erases documents and
// starts clean on re-sign-in.
// Note: the 503 storage-purge-failure path (read-only RINAVI_STORAGE_DIR) is not
// reachable from the browser against the compose stack without changing the
// container, so it is covered by
// backend/tests/integration/test_deletion.py::test_delete_account_keeps_account_when_storage_purge_fails
// instead of by this journey.
test("withdrawing consent and deleting the account erases documents and starts clean on next sign-in", async ({
  page,
}) => {
  const email = `e2e-erasure-${Date.now()}@example.com`;
  await signIn(page, email);
  await uploadDocuments(page, [
    { name: "income.pdf", buffer: makeTextPdf(INCOME_LINES) },
  ]);

  await page.goto("/consent");
  const docConsent = page.getByTestId("consent-documents.processing");
  await expect(docConsent).toContainText("Allowed on");
  page.once("dialog", (dialog) => void dialog.accept());
  await docConsent.getByRole("button", { name: "Withdraw" }).click();
  await expect(docConsent).toContainText("Withdrawn on");

  // Withdrawal has to revoke access itself, not merely precede deletion: the
  // vault re-reads the grants on load, so the gate must be back for this
  // session while the document still exists.
  await page.goto("/vault");
  await expect(
    page.getByRole("button", { name: "Allow document processing" }),
  ).toBeVisible();
  await expect(page.getByTestId("document-row")).toHaveCount(0);

  await page.goto("/account");
  await expect(page.getByTestId("account-user")).toContainText(email);
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Delete my account" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByLabel("Email")).toBeVisible();

  await signIn(page, email);
  await page.goto("/vault");
  await expect(
    page.getByRole("button", { name: "Allow document processing" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Allow document processing" })
    .click();
  await expect(page.getByTestId("vault-empty")).toBeVisible();
  await expect(page.getByTestId("document-row")).toHaveCount(0);
});

// Q1.4: Hitting the per-session export limit surfaces the 429 explanation
// in-page instead of downloading an error body.
test("rate-limited account export explains the failure in-page without downloading an error body", async ({
  page,
}) => {
  const email = `e2e-export-limit-${Date.now()}@example.com`;
  await signIn(page, email);
  await page.goto("/account");
  await expect(page.getByTestId("account-user")).toContainText(email);

  const exportButton = page.getByRole("button", {
    name: "Download account record and permissions",
  });

  // Backend EXPORT_LIMIT defaults to 20/hour per session (RINAVI_RATE_LIMIT_EXPORT);
  // the export works from the page, so the click becomes a real download. This
  // journey spends exactly that budget — change the two together.
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    exportButton.click(),
  ]);
  expect(download.suggestedFilename()).toBe("rinavi-account-export.json");
  await expect(exportButton).toBeEnabled();

  // A browser stops granting script-initiated downloads after about a dozen,
  // so the rest of the budget is spent from the page with the same fetch the
  // export button uses, rather than by clicking twenty times. What this
  // journey is about — the refusal surfacing in the page instead of as a
  // downloaded error body — is still exercised through the button below.
  const statuses = await page.evaluate(async (apiUrl) => {
    const seen: number[] = [];
    for (let attempt = 0; attempt < 19; attempt += 1) {
      const response = await fetch(`${apiUrl}/api/v1/auth/export`, {
        credentials: "include",
      });
      seen.push(response.status);
    }
    return seen;
  }, API_URL);
  expect(statuses).toEqual(Array(19).fill(200));

  let unexpectedDownload = false;
  page.once("download", () => {
    unexpectedDownload = true;
  });

  await exportButton.click();
  await expect(page.getByTestId("account-error")).toContainText(
    "Too many requests; please wait before retrying",
  );
  expect(unexpectedDownload).toBe(false);
});
