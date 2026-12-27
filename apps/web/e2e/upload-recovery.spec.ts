import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

import {
  INCOME_LINES,
  makeTextPdf,
  promoteAndConfirmProfile,
  signIn,
  uploadDocuments,
} from "./helpers";

// G8 follow-up (F1, F2, F6): what a citizen reads when an upload is empty or
// fails, and what the delete confirmation says. Synthetic data only.
//
// Real browser against the real backend unless a test says "mocked". Where a
// test intercepts a request it says so, and what it proves is limited to the
// page's reaction.

const INCOME_DOCUMENT = { name: "income.pdf", buffer: makeTextPdf(INCOME_LINES) };
const NOT_SAVED = /not saved|nothing was saved|not stored|wasn't saved/i;

async function openVault(page: Page, label: string): Promise<void> {
  await signIn(page, `e2e-${label}-${Date.now()}@example.com`);
  await page.goto("/vault");
  await page.getByRole("button", { name: "Allow document processing" }).click();
  await expect(page.getByLabel("Document file")).toBeVisible();
}

async function chooseAndUpload(
  page: Page,
  name: string,
  mimeType: string,
  buffer: Buffer,
): Promise<void> {
  await page.getByLabel("Document file").setInputFiles({ name, mimeType, buffer });
  await page.getByRole("button", { name: "Upload document" }).click();
}

test("an empty file is called empty, not unsupported, and a real file then works", async ({
  page,
}) => {
  await openVault(page, "empty-file");

  // Real backend, real 422: no route interception.
  await chooseAndUpload(page, "empty.txt", "text/plain", Buffer.alloc(0));

  const error = page.getByTestId("vault-error");
  await expect(error).toContainText("That file is empty");
  await expect(error).toContainText("Choose a document that is not empty");
  await expect(error).not.toContainText("Supported types");
  await expect(error).toHaveAttribute("role", "alert");
  await expect(page.getByTestId("document-row")).toHaveCount(0);

  // The same page accepts a document with content straight afterwards.
  await chooseAndUpload(
    page,
    "certificate.txt",
    "text/plain",
    Buffer.from("Applicant Name: Asha Devi\n"),
  );
  await expect(
    page.getByTestId("document-row").filter({ hasText: "certificate.txt" }),
  ).toContainText("Ready");
  await expect(error).toHaveCount(0);
});

test("an unsupported file still gets the supported-types answer", async ({ page }) => {
  await openVault(page, "unsupported-file");

  await chooseAndUpload(page, "notes.docx", "application/zip", Buffer.from("PK\u0003\u0004zip"));

  await expect(page.getByTestId("vault-error")).toContainText(
    "Supported types: PDF, PNG, JPEG, TXT.",
  );
  await expect(page.getByTestId("vault-error")).not.toContainText("empty");
});

test("when the server stored the file but the reply was lost, the message does not say it was not saved and the list shows it", async ({
  page,
}) => {
  await openVault(page, "lost-reply");

  // Mocked reply loss: the request really reaches the backend and is stored,
  // then the response is dropped on its way back.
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

  await chooseAndUpload(page, INCOME_DOCUMENT.name, "application/pdf", INCOME_DOCUMENT.buffer);

  const error = page.getByTestId("vault-error");
  await expect(error).toContainText("could not complete or confirm this upload");
  await expect(error).toContainText("may or may not have been saved");
  await expect(error).toContainText("Check your document list before trying again");
  await expect(error).not.toContainText(NOT_SAVED);
  await expect(error).toHaveAttribute("role", "alert");
  // The page re-read the list, so the citizen can see the file did arrive and
  // does not need to upload it again.
  await expect(
    page.getByTestId("document-row").filter({ hasText: "income.pdf" }),
  ).toHaveCount(1);
  await expect(page.getByTestId("vault-notice")).toHaveCount(0);
});

test("when the request never reaches the server the list stays empty and a retry adds exactly one document", async ({
  page,
}) => {
  await openVault(page, "no-connection");

  // Mocked connection failure: the request is aborted before it leaves.
  let blocked = true;
  await page.route("**/api/v1/vault/documents", async (route) => {
    if (blocked && route.request().method() === "POST") {
      await route.abort("failed");
      return;
    }
    await route.continue();
  });

  await chooseAndUpload(page, INCOME_DOCUMENT.name, "application/pdf", INCOME_DOCUMENT.buffer);

  const error = page.getByTestId("vault-error");
  await expect(error).toContainText("could not reach the server");
  await expect(error).toContainText("Check your document list");
  await expect(page.getByTestId("document-row")).toHaveCount(0);

  blocked = false;
  await chooseAndUpload(page, INCOME_DOCUMENT.name, "application/pdf", INCOME_DOCUMENT.buffer);
  await expect(
    page.getByTestId("document-row").filter({ hasText: "income.pdf" }),
  ).toContainText("Ready");
  await expect(page.getByTestId("document-row")).toHaveCount(1);
  await expect(error).toHaveCount(0);
});

test("a server error (mocked 503) gets the unconfirmed guidance and none of its internal text", async ({
  page,
}) => {
  await openVault(page, "server-error");

  await page.route("**/api/v1/vault/documents", async (route) => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    await route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ detail: "storage backend traceback: /var/lib/secret/path" }),
    });
  });

  await chooseAndUpload(page, INCOME_DOCUMENT.name, "application/pdf", INCOME_DOCUMENT.buffer);

  const error = page.getByTestId("vault-error");
  await expect(error).toContainText("ran into a problem and could not complete or confirm");
  await expect(error).toContainText("Check your document list before trying again");
  await expect(error).not.toContainText("traceback");
  await expect(error).not.toContainText("/var/lib");
});

test("a failed upload (mocked abort): the keyboard reaches the retry, which succeeds once the API answers", async ({
  page,
}) => {
  await openVault(page, "keyboard-retry");

  let blocked = true;
  await page.route("**/api/v1/vault/documents", async (route) => {
    if (blocked && route.request().method() === "POST") {
      await route.abort("failed");
      return;
    }
    await route.continue();
  });

  await page.getByLabel("Document file").setInputFiles({
    name: INCOME_DOCUMENT.name,
    mimeType: "application/pdf",
    buffer: INCOME_DOCUMENT.buffer,
  });
  // Keyboard only: focus the file input, Tab to the button, press Enter.
  await page.getByLabel("Document file").focus();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Upload document" })).toBeFocused();
  await page.keyboard.press("Enter");

  const error = page.getByRole("alert").filter({ hasText: "could not complete or confirm" });
  await expect(error).toBeVisible();
  // The alert is a live region and is not hidden from assistive technology.
  await expect(error).not.toHaveAttribute("aria-hidden", "true");

  blocked = false;
  await page.getByLabel("Document file").setInputFiles({
    name: INCOME_DOCUMENT.name,
    mimeType: "application/pdf",
    buffer: INCOME_DOCUMENT.buffer,
  });
  await page.getByLabel("Document file").focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(
    page.getByTestId("document-row").filter({ hasText: "income.pdf" }),
  ).toContainText("Ready");
  await expect(error).toHaveCount(0);
});

test("the delete confirmation says what is deleted and what stays, and the profile state matches it", async ({
  page,
}) => {
  test.setTimeout(150_000);
  await signIn(page, `e2e-delete-explained-${Date.now()}@example.com`);
  await uploadDocuments(page, [INCOME_DOCUMENT]);
  await promoteAndConfirmProfile(page);
  await page.goto("/vault");

  const dialogs: string[] = [];
  page.once("dialog", async (dialog) => {
    dialogs.push(dialog.message());
    await dialog.dismiss();
  });
  await page.getByTestId("document-row").getByRole("button", { name: "Delete" }).click();
  // Declining keeps everything.
  await expect(page.getByTestId("document-row")).toHaveCount(1);
  expect(dialogs).toHaveLength(1);
  const text = dialogs[0];
  expect(text).toContain("The document and the information RINAVI read from it will be deleted.");
  expect(text).toContain("Profile values already saved from it, if there are any, will stay.");
  expect(text).toContain('marked "Needs re-check"');
  expect(text).toContain("correct or remove them separately on your profile page");
  expect(text).toContain("This cannot be undone.");

  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByTestId("document-row").getByRole("button", { name: "Delete" }).click();
  await expect(page.getByTestId("vault-empty")).toBeVisible();

  // What the confirmation promised is what the profile page now shows.
  await page.goto("/profile");
  const values = page.getByTestId("profile-value");
  await expect(values.first()).toBeVisible();
  const before = await values.count();
  expect(before).toBeGreaterThan(0);
  for (let index = 0; index < before; index += 1) {
    await expect(values.nth(index)).toContainText(
      "Needs re-check — the source document was deleted",
    );
    await expect(values.nth(index).getByRole("button", { name: "Correct" })).toBeVisible();
    await expect(values.nth(index).getByRole("button", { name: "Remove" })).toBeVisible();
  }

  // And they can be removed one at a time, separately from the document.
  await values.first().getByRole("button", { name: "Remove" }).click();
  await expect(values).toHaveCount(before - 1);
});

test("axe finds no WCAG A/AA violations on the vault page while each new message is showing", async ({
  page,
}) => {
  await openVault(page, "axe-messages");
  const tags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"];

  await chooseAndUpload(page, "empty.txt", "text/plain", Buffer.alloc(0));
  await expect(page.getByTestId("vault-error")).toContainText("That file is empty");
  const empty = await new AxeBuilder({ page }).withTags(tags).analyze();
  expect(empty.violations.map((v) => `${v.id}: ${v.nodes[0]?.target}`)).toEqual([]);

  await page.route("**/api/v1/vault/documents", async (route) => {
    if (route.request().method() === "POST") {
      await route.abort("failed");
      return;
    }
    await route.continue();
  });
  await chooseAndUpload(page, INCOME_DOCUMENT.name, "application/pdf", INCOME_DOCUMENT.buffer);
  await expect(page.getByTestId("vault-error")).toContainText("could not reach the server");
  const unconfirmed = await new AxeBuilder({ page }).withTags(tags).analyze();
  expect(unconfirmed.violations.map((v) => `${v.id}: ${v.nodes[0]?.target}`)).toEqual([]);
});
