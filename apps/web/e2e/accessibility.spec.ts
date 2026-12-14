import { readFileSync } from "node:fs";
import path from "node:path";

import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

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

type BaselineEntry = {
  route: string;
  rule: string;
  target: string;
  reason: string;
  expires: string; // YYYY-MM-DD
};

type BaselineFile = {
  exceptions: BaselineEntry[];
};

const WCAG_TAGS = [
  "wcag2a",
  "wcag2aa",
  "wcag21a",
  "wcag21aa",
  "wcag22a",
  "wcag22aa",
];

function loadUnexpiredBaseline(): BaselineEntry[] {
  const baselinePath = path.resolve(__dirname, "axe-baseline.json");
  const parsed = JSON.parse(
    readFileSync(baselinePath, "utf8"),
  ) as BaselineFile;
  const today = new Date().toISOString().slice(0, 10);

  const expired = parsed.exceptions.filter((entry) => entry.expires < today);
  expect(
    expired,
    `Expired axe baseline exception(s) require a decision: ${JSON.stringify(expired)}`,
  ).toEqual([]);

  return parsed.exceptions;
}

async function assertNoUnbaselinedViolations(
  page: Page,
  routeLabel: string,
  baseline: BaselineEntry[],
): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();

  const unbaselined = results.violations.flatMap((violation) =>
    violation.nodes
      .filter((node) => {
        const target = node.target.join(" ");
        return !baseline.some(
          (entry) =>
            entry.route === routeLabel &&
            entry.rule === violation.id &&
            entry.target === target,
        );
      })
      .map((node) => ({
        route: routeLabel,
        rule: violation.id,
        impact: violation.impact,
        target: node.target.join(" "),
        summary: node.failureSummary ?? violation.help,
      })),
  );

  expect(
    unbaselined,
    `${routeLabel}: WCAG 2.2 AA violations found`,
  ).toEqual([]);
}

// Q4: the automated half of D6 — an @axe-core/playwright scan of every
// top-level route and the three object routes (draft, case, packet). D6 also
// asks for full keyboard traversal of the citizen journey, including dialog
// focus and focus return; keyboard-journey.spec.ts covers the full journey with
// the OS file picker stubbed, keyboard.spec.ts covers the skip link and the
// sign-in/consent controls, and the OS file picker and screen-reader pass
// remain manual. The baseline is intentionally empty, so any axe violation at
// any impact fails the suite rather than being grandfathered in.
test("D6 primary pages pass axe WCAG 2.2 AA", async ({
  page,
}) => {
  const baseline = loadUnexpiredBaseline();
  const email = `e2e-axe-${Date.now()}@example.com`;

  await page.goto("/invite");
  await assertNoUnbaselinedViolations(page, "/invite", baseline);

  await signIn(page, email);
  await assertNoUnbaselinedViolations(page, "/", baseline);

  await page.goto("/catalog");
  await assertNoUnbaselinedViolations(page, "/catalog", baseline);

  await uploadDocuments(page, [
    { name: "income.pdf", buffer: makeTextPdf(INCOME_LINES) },
    { name: "identity.pdf", buffer: makeTextPdf(IDENTITY_LINES) },
  ]);
  await assertNoUnbaselinedViolations(page, "/vault", baseline);

  // The upload journey's other states: the values RINAVI read, with source
  // line and confidence, and the in-page refusal of an oversized file.
  await page
    .getByRole("button", { name: "What RINAVI read from income.pdf" })
    .click();
  await expect(
    page.getByTestId("extracted-field").first(),
  ).toBeVisible();
  await assertNoUnbaselinedViolations(page, "/vault (values panel)", baseline);

  await page.getByLabel("Document file").setInputFiles({
    name: "too-big.txt",
    mimeType: "text/plain",
    buffer: Buffer.alloc(10 * 1024 * 1024 + 1, "a"),
  });
  await expect(page.getByTestId("file-error")).toBeVisible();
  await assertNoUnbaselinedViolations(page, "/vault (file error)", baseline);

  await page.goto("/consent");
  await assertNoUnbaselinedViolations(page, "/consent", baseline);

  await page.goto("/account");
  await assertNoUnbaselinedViolations(page, "/account", baseline);

  await promoteAndConfirmProfile(page);
  await assertNoUnbaselinedViolations(page, "/profile", baseline);

  await page.goto("/applications");
  await assertNoUnbaselinedViolations(page, "/applications", baseline);

  // Completion now requires locker.tracking as well as preparation, so grant
  // tracking before finishing the draft rather than on the case page after it.
  await allowTracking(page);
  await openNewDraft(page);
  await expect(page.getByTestId("submission-notice")).toContainText(
    "RINAVI prepares this draft for your review only",
  );

  const purpose = page.locator("#field-purpose");
  await purpose.fill("Scholarship application");
  await purpose
    .locator("..")
    .getByRole("button", { name: "Save" })
    .click();

  await attachEvidence(page, "identity_proof", "identity.pdf", 1);
  await attachEvidence(page, "income_evidence", "income.pdf", 2);
  await attachEvidence(page, "residence_proof", "identity.pdf", 3);

  await page.locator("#declaration").click();
  await expect(page.locator("#declaration")).toBeChecked();
  await expect(page.getByTestId("draft-ready")).toBeVisible();
  await assertNoUnbaselinedViolations(
    page,
    "/applications/[draft]",
    baseline,
  );

  await page.getByTestId("complete-draft").click();
  await expect(page).toHaveURL(/\/locker\/[^/]+$/);
  await expect(page.getByTestId("packet-link")).toBeVisible();
  await assertNoUnbaselinedViolations(
    page,
    "/locker/[case]",
    baseline,
  );

  const caseUrl = page.url();
  await page.goto("/locker");
  await assertNoUnbaselinedViolations(page, "/locker", baseline);
  await page.goto(caseUrl);

  await page.getByTestId("packet-link").click();
  await expect(page).toHaveURL(/\/locker\/[^/]+\/packet$/);
  await expect(page.getByTestId("packet-print")).toBeVisible();
  await assertNoUnbaselinedViolations(
    page,
    "/locker/[case]/packet",
    baseline,
  );
});
