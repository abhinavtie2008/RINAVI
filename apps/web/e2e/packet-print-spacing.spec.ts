import { expect, test, type Page } from "@playwright/test";

const CASE_ID = "case-print";
const CASE_URL = "**/api/v1/locker/cases/" + CASE_ID;

type PacketFixture = {
  id: string;
  service_slug: string;
  service_name: string;
  status: "prepared";
  reference_number: string;
  created_at: string;
  draft_id: null;
  pack_version: string;
  acknowledgement_number: null;
  deadline_at: null;
  outcome_notes: null;
  updated_at: string;
  events: [];
  packet_snapshot: {
    fields: { id: string; label: string; value: string; origin: string }[];
    evidence: {
      group_id: string;
      group_label: string;
      documents: { document_id: string; filename: string }[];
    }[];
    declaration: { required: boolean; text: string };
    official_channel_steps: string[];
    processing_time: string | null;
    not_a_submission_notice: string;
    portal_down_guidance: string;
    acknowledgement_guidance: string;
  };
};

function packetFixture(overrides: Partial<PacketFixture> = {}): PacketFixture {
  return {
    id: CASE_ID,
    service_slug: "income-certificate-delhi",
    service_name: "Income Certificate (Delhi)",
    status: "prepared",
    reference_number: "REF-PRINT-1",
    created_at: "2026-12-06T00:00:00Z",
    draft_id: null,
    pack_version: "1",
    acknowledgement_number: null,
    deadline_at: null,
    outcome_notes: null,
    updated_at: "2026-12-06T00:00:00Z",
    events: [],
    packet_snapshot: {
      fields: [
        { id: "applicant_name", label: "Applicant name", value: "Asha Devi", origin: "profile" },
        { id: "annual_income", label: "Annual income", value: "120000", origin: "profile" },
      ],
      evidence: [
        {
          group_id: "identity_proof",
          group_label: "Identity proof",
          documents: [{ document_id: "doc-1", filename: "identity.pdf" }],
        },
      ],
      declaration: {
        required: true,
        text: "I declare that the information I have provided is true to the best of my knowledge.",
      },
      official_channel_steps: [
        "Open the official portal and choose the service.",
        "Upload this packet and review the application before submitting it.",
      ],
      processing_time: "Usually 7 working days.",
      not_a_submission_notice:
        "NOT a submission: RINAVI prepared this packet for your review. Submit it only through the official channel.",
      portal_down_guidance: "If the official portal is down, try again later.",
      acknowledgement_guidance: "Keep the acknowledgement number for your records.",
    },
    ...overrides,
  };
}

async function openPacket(page: Page, fixture = packetFixture()): Promise<void> {
  await page.route(CASE_URL, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(fixture) }),
  );
  await page.goto("/locker/" + CASE_ID + "/packet");
  await expect(
    page.getByRole("heading", { level: 1, name: fixture.service_name }),
  ).toBeVisible();
}

async function horizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
}

async function overflowingElements(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const viewport = window.innerWidth;
    return [...document.querySelectorAll<HTMLElement>("html, body, body *")]
      .map((element) => {
        const rect = element.getBoundingClientRect();
        return {
          element,
          rect,
          overflow: element.scrollWidth - element.clientWidth,
        };
      })
      .filter(
        ({ rect, overflow }) =>
          rect.right > viewport + 1 ||
          rect.left < -1 ||
          overflow > 1,
      )
      .sort((a, b) => b.rect.right - a.rect.right)
      .slice(0, 8)
      .map(
        ({ element, rect, overflow }) =>
          `${element.tagName.toLowerCase()}.${String(element.className)} ` +
          `width=${Math.round(rect.width)} right=${Math.round(rect.right)} ` +
          `scroll=${element.scrollWidth}/${element.clientWidth} overflow=${overflow}`,
      );
  });
}

const textSpacingCss = [
  "* {",
  "  line-height: 1.5 !important;",
  "  letter-spacing: 0.12em !important;",
  "  word-spacing: 0.16em !important;",
  "}",
  "p { margin-bottom: 2em !important; }",
].join("\n");

test("packet print media hides navigation and controls and makes a real PDF", async ({
  page,
}, testInfo) => {
  await openPacket(page);
  await expect(page.getByTestId("packet-print")).toBeVisible();

  await page.emulateMedia({ media: "print" });
  await expect(page.getByTestId("packet-print")).toBeHidden();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeHidden();
  await expect(page.getByRole("heading", { name: "Declaration" })).toBeVisible();
  await expect(page.getByText("NOT a submission", { exact: false })).toBeVisible();
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(1);

  const pdf = await page.pdf({
    format: "A4",
    printBackground: true,
    path: testInfo.outputPath("packet-print.pdf"),
  });
  expect(pdf.byteLength).toBeGreaterThan(2000);
  await testInfo.attach("packet-print.pdf", {
    body: pdf,
    contentType: "application/pdf",
  });
  await page.screenshot({
    path: testInfo.outputPath("packet-print.png"),
    fullPage: true,
  });
});

test("packet survives the WCAG text-spacing override at desktop and 320px", async ({
  page,
}, testInfo) => {
  await openPacket(page);
  await page.addStyleTag({ content: textSpacingCss });

  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.getByTestId("packet-print")).toBeVisible();
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(1);
  }

  await page.screenshot({
    path: testInfo.outputPath("packet-text-spacing-320.png"),
    fullPage: true,
  });
});

test("packet wraps a long unbroken value at 320px", async ({ page }) => {
  const longToken = "A".repeat(140);
  const fixture = packetFixture({
    service_name: "Income Certificate " + longToken,
    packet_snapshot: {
      fields: [
        {
          id: "long_value",
          label: "Reference detail",
          value: "Prefix " + longToken + " suffix",
          origin: "profile",
        },
      ],
      evidence: [
        {
          group_id: "identity_proof",
          group_label: "Identity proof",
          documents: [{ document_id: "doc-long", filename: longToken + ".pdf" }],
        },
      ],
      declaration: { required: true, text: "Declaration text." },
      official_channel_steps: ["Step " + longToken],
      processing_time: null,
      not_a_submission_notice: "NOT a submission.",
      portal_down_guidance: "Try again later.",
      acknowledgement_guidance: "Keep this packet.",
    },
  });

  await page.setViewportSize({ width: 320, height: 900 });
  await openPacket(page, fixture);
  await expect(page.getByText("Prefix " + longToken + " suffix")).toBeVisible();
  const offenders = await overflowingElements(page);
  expect(await horizontalOverflow(page), offenders.join(", ")).toBeLessThanOrEqual(1);
});