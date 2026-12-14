import { expect, test, type Page } from "@playwright/test";

import { signIn } from "./helpers";

const ONE_PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=",
  "base64",
);

async function allowDocumentProcessing(page: Page) {
  await page.goto("/vault");
  await page.getByRole("button", { name: "Allow document processing" }).click();
  await expect(page.getByLabel("Document file")).toBeVisible();
}

async function uploadFile(
  page: Page,
  file: { name: string; mimeType: string; buffer: Buffer },
) {
  await page.getByLabel("Document file").setInputFiles(file);
  await page.getByRole("button", { name: "Upload document" }).click();
}

// Q3: an image is accepted for storage, but RINAVI's extractor has no OCR. The
// page must say so instead of presenting the upload as a usable document.
test("an image upload is stored but clearly marked as not readable", async ({
  page,
}) => {
  const email = `e2e-image-${Date.now()}@example.com`;
  await signIn(page, email);
  await allowDocumentProcessing(page);

  await expect(page.getByTestId("upload-guidance")).toContainText(
    "has no image text recognition",
  );

  await uploadFile(page, {
    name: "scan.png",
    mimeType: "image/png",
    buffer: ONE_PIXEL_PNG,
  });

  const row = page.getByTestId("document-row").filter({ hasText: "scan.png" });
  await expect(row).toContainText("Needs attention");
  await expect(row).toContainText("Image text recognition is not configured");
  await expect(row).not.toContainText("ocr_not_configured");
  await expect(page.getByTestId("vault-notice")).toContainText(
    "Image text recognition is not configured",
  );
});

// Q3: a malformed PDF must surface as "needs attention" with readable advice,
// never as a raw parser note or a silent success.
test("a malformed PDF is reported as unreadable rather than accepted", async ({
  page,
}) => {
  const email = `e2e-broken-pdf-${Date.now()}@example.com`;
  await signIn(page, email);
  await allowDocumentProcessing(page);

  await uploadFile(page, {
    name: "broken.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\nthis is not a PDF\n%%EOF\n", "latin1"),
  });

  const row = page.getByTestId("document-row").filter({ hasText: "broken.pdf" });
  await expect(row).toContainText("Needs attention");
  await expect(row).toContainText(/could not read this file|No readable text/);
  await expect(row).not.toContainText("extraction_failed");
});

// Q3: an unsupported type is refused in-page, and no phantom row appears.
test("an unsupported file type is refused with the supported list", async ({
  page,
}) => {
  const email = `e2e-unsupported-${Date.now()}@example.com`;
  await signIn(page, email);
  await allowDocumentProcessing(page);

  await uploadFile(page, {
    name: "notes.docx",
    mimeType:
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    // ZIP magic plus a byte that cannot be UTF-8 text: the server sniffs
    // content, so an extension alone would not make this unsupported.
    buffer: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0xff]),
  });

  await expect(page.getByTestId("vault-error")).toContainText(
    "RINAVI cannot use this type of file",
  );
  await expect(page.getByTestId("document-row")).toHaveCount(0);
});

// Upload journey: a readable synthetic document can be opened to see each value
// with its source line and confidence, and the citizen is told where to confirm.
test("a processed document shows what RINAVI read, with line and confidence", async ({
  page,
}) => {
  const email = `e2e-fields-${Date.now()}@example.com`;
  await signIn(page, email);
  await allowDocumentProcessing(page);

  await page.getByLabel("Document file").setInputFiles({
    name: "specimen-certificate.txt",
    mimeType: "text/plain",
    buffer: Buffer.from(
      ["Applicant Name: SPECIMEN Asha Devi", "Annual Income: Rs. 1,20,000"].join(
        "\n",
      ),
      "utf8",
    ),
  });
  await page.getByRole("button", { name: "Upload document" }).click();

  const row = page
    .getByTestId("document-row")
    .filter({ hasText: "specimen-certificate.txt" });
  await expect(row).toContainText("Ready");

  const toggle = row.getByRole("button", {
    name: "What RINAVI read from specimen-certificate.txt",
  });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  // Operated from the keyboard, as a screen-reader user would.
  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");

  const panel = row.getByTestId("extracted-fields");
  await expect(panel).toContainText("does not submit anything");
  await expect(panel).toContainText("Full name");
  await expect(panel).toContainText("SPECIMEN Asha Devi");
  await expect(panel).toContainText("Read from line 1");
  await expect(panel).toContainText("Annual income");
  await expect(panel).toContainText("Read from line 2");
  await expect(panel).toContainText("confidence");
});

// Upload journey: an oversized file is refused before it is sent.
test("a file over 10 MB is refused in the page before any upload", async ({
  page,
}) => {
  const email = `e2e-too-big-${Date.now()}@example.com`;
  await signIn(page, email);
  await allowDocumentProcessing(page);

  let uploadRequests = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/documents")) {
      uploadRequests += 1;
    }
  });

  await page.getByLabel("Document file").setInputFiles({
    name: "too-big.txt",
    mimeType: "text/plain",
    buffer: Buffer.alloc(10 * 1024 * 1024 + 1, "a"),
  });

  await expect(page.getByTestId("file-error")).toContainText(
    "larger than 10 MB",
  );
  await expect(
    page.getByRole("button", { name: "Upload document" }),
  ).toBeDisabled();
  expect(uploadRequests).toBe(0);
});
