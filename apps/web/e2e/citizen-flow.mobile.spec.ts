import { expect, test, type Page } from "@playwright/test";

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

const MIN_TAP_TARGET_PX = 24;

async function assertMobileLayout(page: Page, routeLabel: string): Promise<void> {
  const layout = await page.evaluate((minPx) => {
    const horizontalOverflow =
      document.documentElement.scrollWidth - window.innerWidth;

    const smallTargets: Array<{
      tag: string;
      text: string;
      width: number;
      height: number;
    }> = [];

    // Inline links are included on purpose: none of the four pages has one
    // today, so the 24px floor is enforceable here. WCAG 2.2 SC 2.5.8 exempts a
    // link inside a sentence; if a page gains one, exempt that link rather than
    // lowering the floor for buttons.
    const controls = document.querySelectorAll<HTMLElement>(
      "button, a[href], select, input",
    );
    for (const el of controls) {
      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") {
        continue;
      }
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        continue;
      }
      if (rect.width < minPx || rect.height < minPx) {
        const label =
          el.getAttribute("aria-label") ??
          el.textContent?.trim() ??
          el.id ??
          el.tagName;
        smallTargets.push({
          tag: el.tagName.toLowerCase(),
          text: label.slice(0, 40),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        });
      }
    }

    return {
      innerWidth: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      horizontalOverflow,
      smallTargets,
    };
  }, MIN_TAP_TARGET_PX);

  expect(
    layout.horizontalOverflow,
    `${routeLabel}: horizontal overflow (scrollWidth=${layout.scrollWidth} > innerWidth=${layout.innerWidth})`,
  ).toBeLessThanOrEqual(0);

  expect(
    layout.smallTargets,
    `${routeLabel}: interactive controls below ${MIN_TAP_TARGET_PX}x${MIN_TAP_TARGET_PX}px: ${JSON.stringify(layout.smallTargets)}`,
  ).toEqual([]);
}

// Q3: A full citizen journey at 390x844 and at 320x640. The narrower run is
// the WCAG 1.4.10 reflow check: 320 CSS px is what 400% zoom leaves at a
// 1280px window. Both runs enforce D6 tap targets (>= 24x24), zero horizontal
// overflow on vault, profile, draft and packet, and a declaration checkbox
// that stays inside the viewport.
const VIEWPORTS = [
  { width: 390, height: 844, label: "390x844" },
  { width: 320, height: 640, label: "320x640 reflow" },
];

for (const viewport of VIEWPORTS) {
  test(`mobile viewport (${viewport.label}): full citizen journey fits without horizontal scroll or undersized tap targets`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const email = `e2e-mobile-${Date.now()}-${viewport.width}@example.com`;

    await signIn(page, email);

    await uploadDocuments(page, [
      { name: "income.pdf", buffer: makeTextPdf(INCOME_LINES) },
      { name: "identity.pdf", buffer: makeTextPdf(IDENTITY_LINES) },
    ]);
    await assertMobileLayout(page, "/vault");

    await promoteAndConfirmProfile(page);
    await assertMobileLayout(page, "/profile");

    await openNewDraft(page);
    await expect(page.getByTestId("submission-notice")).toContainText(
      "RINAVI prepares this draft for your review only",
    );
    await assertMobileLayout(page, "/applications/[draft]");

    const purpose = page.locator("#field-purpose");
    await purpose.fill("Scholarship application");
    await purpose
      .locator("..")
      .getByRole("button", { name: "Save" })
      .click();

    await attachEvidence(page, "identity_proof", "identity.pdf", 1);
    await attachEvidence(page, "income_evidence", "income.pdf", 2);
    await attachEvidence(page, "residence_proof", "identity.pdf", 3);

    const declaration = page.locator("#declaration");
    await declaration.scrollIntoViewIfNeeded();
    const box = await declaration.boundingBox();
    expect(box, "declaration checkbox bounding box must exist").not.toBeNull();
    if (box) {
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    }
    await declaration.click();
    await expect(declaration).toBeChecked();
    await expect(page.getByTestId("draft-ready")).toBeVisible();

    await page.getByTestId("complete-draft").click();
    await expect(page).toHaveURL(/\/locker\/[^/]+$/);
    // Finishing a draft lands on the case page, which is consent-gated like
    // /locker itself: the citizen allows tracking here and the case loads in
    // place, without a detour through another route.
    await page
      .getByRole("button", { name: "Allow application tracking" })
      .click();
    await expect(page.getByTestId("packet-link")).toBeVisible();
    await page.getByTestId("packet-link").click();
    await expect(page).toHaveURL(/\/locker\/[^/]+\/packet$/);
    await expect(page.getByTestId("packet-print")).toBeVisible();
    await assertMobileLayout(page, "/locker/[case]/packet");
  });
}
