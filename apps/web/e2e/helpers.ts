import { expect, type Page } from "@playwright/test";

export const INCOME_LINES = [
  "Applicant Name: Asha Devi",
  "Father's Name: Rajesh Devi",
  "Date of Birth: 12/03/1994",
  "Gender: Female",
  "Address: 14, Nehru Colony, Example Nagar",
  "Annual Income: Rs. 1,20,000",
];

export const IDENTITY_LINES = [
  "Applicant Name: Asha Devi",
  "Aadhaar: 1234 5678 9012",
];

export type DemoDocument = { name: string; buffer: Buffer };

/**
 * Single-page text PDF mirroring backend/tests/factories.py so the pipeline
 * receives a real text layer without committing binary fixtures.
 */
export function makeTextPdf(lines: string[]): Buffer {
  const contentLines = ["BT", "/F1 12 Tf", "72 760 Td", "14 TL"];
  for (const line of lines) {
    const escaped = line
      .replace(/\\/g, "\\\\")
      .replace(/\(/g, "\\(")
      .replace(/\)/g, "\\)");
    contentLines.push(`(${escaped}) Tj T*`);
  }
  contentLines.push("ET");
  const content = contentLines.join("\n");

  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R " +
      "/Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(pdf, "latin1"));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xrefStart = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  pdf +=
    "trailer\n" +
    `<< /Size ${objects.length + 1} /Root 1 0 R >>\n` +
    `startxref\n${xrefStart}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

export async function signIn(page: Page, email: string): Promise<void> {
  await page.goto("/");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByTestId("signed-in")).toContainText(email);
}

export async function uploadDocuments(
  page: Page,
  documents: DemoDocument[],
): Promise<void> {
  await page.goto("/vault");
  await page
    .getByRole("button", { name: "Allow document processing" })
    .click();
  await expect(page.getByLabel("Document file")).toBeVisible();

  for (const document of documents) {
    await page.getByLabel("Document file").setInputFiles({
      name: document.name,
      mimeType: "application/pdf",
      buffer: document.buffer,
    });
    await page.getByRole("button", { name: "Upload document" }).click();
    await expect(
      page.getByTestId("document-row").filter({ hasText: document.name }),
    ).toContainText("Ready");
  }
}

export async function promoteAndConfirmProfile(page: Page): Promise<void> {
  await page.goto("/profile");
  await page.getByRole("button", { name: "Allow profile storage" }).click();
  await expect(page.getByTestId("promote-section")).toBeVisible();

  await page
    .locator("li", { hasText: "income.pdf" })
    .getByRole("button", { name: "Use this document" })
    .click();

  // The promoted values arrive unconfirmed; a draft only seeds confirmed ones.
  await expect(
    page.getByTestId("profile-value").filter({ hasText: "Annual income" }),
  ).toContainText("120000");

  const confirm = page.getByRole("button", { name: "Confirm" });
  for (let guard = 0; guard < 10; guard += 1) {
    const remaining = await confirm.count();
    if (remaining === 0) {
      break;
    }
    await confirm.first().click();
    await expect(confirm).toHaveCount(remaining - 1);
  }
  await expect(confirm).toHaveCount(0);
}

export async function allowTracking(page: Page): Promise<void> {
  await page.goto("/locker");
  await page.getByRole("button", { name: "Allow application tracking" }).click();
  await expect(page.getByTestId("locker-empty")).toBeVisible();
}

export async function openNewDraft(page: Page): Promise<void> {
  await page.goto("/applications");
  await page
    .getByRole("button", { name: "Allow application preparation" })
    .click();
  await expect(page.locator("#service-picker")).toBeVisible();
  await page
    .locator("#service-picker")
    .selectOption({ label: "Income Certificate (Delhi)" });
  await page.getByRole("button", { name: "Start new application" }).click();
  await page.getByTestId("draft-row").getByRole("link").click();
}

export async function attachEvidence(
  page: Page,
  groupId: string,
  filename: string,
  expectedLinks: number,
): Promise<void> {
  const select = page.locator(`#attach-${groupId}`);
  await select.selectOption({ label: filename });
  await select.locator("..").getByRole("button", { name: "Attach" }).click();
  await expect(page.getByRole("button", { name: "Remove" })).toHaveCount(
    expectedLinks,
  );
}
