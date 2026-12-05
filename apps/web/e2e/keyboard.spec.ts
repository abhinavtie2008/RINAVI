import { expect, test } from "@playwright/test";

import { signIn } from "./helpers";

// Q4: the keyboard half of D6. The OS file picker and a screen-reader pass
// stay manual; the sign-in, skip-link, nav and consent controls are exercised
// with Tab/Enter only.
test("keyboard users can sign in, skip the nav, and grant document consent", async ({
  page,
}) => {
  const email = `e2e-keyboard-${Date.now()}@example.com`;

  await page.goto("/");
  const emailInput = page.getByLabel("Email");
  // The session probe decides whether the form renders; wait for it before
  // asking the keyboard to move.
  await expect(emailInput).toBeVisible();
  // The dev server adds a focusable dev-tools button that a production build
  // does not have. Walk the first few stops instead of assuming exactly one.
  for (let i = 0; i < 5; i += 1) {
    await page.keyboard.press("Tab");
    if (await emailInput.evaluate((el) => el === document.activeElement)) {
      break;
    }
  }
  await expect(emailInput).toBeFocused();
  await page.keyboard.type(email);
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Continue" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("signed-in")).toContainText(email);

  await page.goto("/vault");
  await expect(page.getByTestId("consent-gate")).toBeVisible();

  const skip = page.getByRole("link", { name: "Skip to main content" });
  for (let i = 0; i < 5; i += 1) {
    await page.keyboard.press("Tab");
    if (await skip.evaluate((el) => el === document.activeElement)) {
      break;
    }
  }
  await expect(skip).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Document vault" }),
  ).toBeFocused();

  // The next Tab must leave the nav behind, not loop back into it.
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("button", { name: "Allow document processing" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Document file")).toBeVisible();
});

// Regression for the 1B follow-up: on these two routes the h1 used to come
// before the nav, so the skip link pointed backwards and the next Tab landed
// on the skip link again. The next Tab must move into the consent gate.
test("the skip link lands after the nav on the other consent-gated pages", async ({
  page,
}) => {
  await signIn(page, `e2e-skip-${Date.now()}@example.com`);

  for (const route of [
    {
      path: "/applications",
      heading: "Applications",
      action: "Allow application preparation",
    },
    {
      path: "/locker",
      heading: "Case locker",
      action: "Allow application tracking",
    },
  ]) {
    await page.goto(route.path);
    await expect(page.getByTestId("consent-gate")).toBeVisible();

    const skip = page.getByRole("link", { name: "Skip to main content" });
    for (let i = 0; i < 5; i += 1) {
      await page.keyboard.press("Tab");
      if (await skip.evaluate((el) => el === document.activeElement)) {
        break;
      }
    }
    await expect(skip).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("heading", { name: route.heading }),
    ).toBeFocused();

    await page.keyboard.press("Tab");
    await expect(
      page.getByRole("button", { name: route.action }),
    ).toBeFocused();
  }
});
