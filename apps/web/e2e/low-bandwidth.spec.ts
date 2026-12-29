import { writeFileSync } from "node:fs";
import path from "node:path";

import { expect, test } from "@playwright/test";

import {
  IDENTITY_LINES,
  INCOME_LINES,
  allowTracking,
  attachEvidence,
  makeTextPdf,
  openNewDraft,
  promoteAndConfirmProfile,
} from "./helpers";

// This is an optional measurement run, not a regression test. It is skipped
// unless RINAVI_LOW_BANDWIDTH=1, so the normal suite stays fast and CI does not
// pay for a full journey at 500 kbps.
const ENABLED = process.env.RINAVI_LOW_BANDWIDTH === "1";

type StepResult = {
  step: string;
  durationMs: number;
  bytes: number;
  requests: number;
  // Request bodies sent, from the Content-Length header. `bytes` above is
  // download only.
  uploadBytes: number;
  // HTTP responses with status 400 or higher, and requests that failed.
  errors: string[];
};

type UploadResult = {
  step: string;
  payloadBytes: number;
  responseBytes: number;
  durationMs: number;
  status: number;
};

test.skip(!ENABLED, "set RINAVI_LOW_BANDWIDTH=1 to run the slow-network measurement");

test("measure the citizen journey at 500 kbps / 400 ms RTT", async ({
  context,
  page,
}) => {
  test.setTimeout(10 * 60 * 1000);

  const client = await context.newCDPSession(page);
  await client.send("Network.enable");
  await client.send("Network.setCacheDisabled", { cacheDisabled: true });
  await client.send("Network.setBypassServiceWorker", { bypass: true });
  await client.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 400,
    downloadThroughput: 62_500,
    uploadThroughput: 62_500,
    connectionType: "cellular3g",
  });

  await page.setViewportSize({ width: 360, height: 640 });

  const results: StepResult[] = [];
  let activeBytes = 0;
  let activeRequests = 0;

  const countFinished = (event: { encodedDataLength: number }) => {
    activeBytes += event.encodedDataLength;
  };
  const countRequest = () => {
    activeRequests += 1;
  };
  client.on("Network.loadingFinished", countFinished);
  client.on("Network.requestWillBeSent", countRequest);

  // Observation only: nothing here changes what the journey does or asserts.
  let activeStep = "";
  let activeUploadBytes = 0;
  let activeErrors: string[] = [];
  const uploads: UploadResult[] = [];
  const sent = new Map<
    string,
    {
      method: string;
      path: string;
      startedAt: number;
      payloadBytes: number;
      status: number;
      multipart: boolean;
    }
  >();
  const requestFor = (requestId: string) => {
    let entry = sent.get(requestId);
    if (!entry) {
      entry = {
        method: "",
        path: "",
        startedAt: 0,
        payloadBytes: 0,
        status: 0,
        multipart: false,
      };
      sent.set(requestId, entry);
    }
    return entry;
  };
  client.on("Network.requestWillBeSent", (event) => {
    const entry = requestFor(event.requestId);
    entry.method = event.request.method;
    entry.path = new URL(event.request.url).pathname;
    entry.startedAt = event.timestamp;
  });
  client.on("Network.requestWillBeSentExtraInfo", (event) => {
    const headers = Object.fromEntries(
      Object.entries(event.headers).map(([k, v]) => [k.toLowerCase(), v]),
    );
    const entry = requestFor(event.requestId);
    entry.payloadBytes = Number(headers["content-length"] ?? 0);
    entry.multipart = String(headers["content-type"] ?? "").startsWith(
      "multipart/form-data",
    );
    activeUploadBytes += entry.payloadBytes;
  });
  client.on("Network.responseReceived", (event) => {
    const entry = requestFor(event.requestId);
    entry.status = event.response.status;
    if (event.response.status >= 400) {
      activeErrors.push(
        `${event.response.status} ${entry.method} ${entry.path}`,
      );
    }
  });
  client.on("Network.loadingFailed", (event) => {
    const entry = requestFor(event.requestId);
    activeErrors.push(`${event.errorText} ${entry.method} ${entry.path}`);
  });
  client.on("Network.loadingFinished", (event) => {
    const entry = sent.get(event.requestId);
    if (entry?.multipart) {
      uploads.push({
        step: activeStep,
        payloadBytes: entry.payloadBytes,
        responseBytes: event.encodedDataLength,
        durationMs: Math.round((event.timestamp - entry.startedAt) * 1000),
        status: entry.status,
      });
    }
  });

  async function measure(step: string, action: () => Promise<void>) {
    activeStep = step;
    activeBytes = 0;
    activeRequests = 0;
    activeUploadBytes = 0;
    activeErrors = [];
    const started = Date.now();
    await action();
    await page.waitForLoadState("networkidle");
    results.push({
      step,
      durationMs: Date.now() - started,
      bytes: activeBytes,
      requests: activeRequests,
      uploadBytes: activeUploadBytes,
      errors: activeErrors,
    });
  }

  const email = `e2e-low-bandwidth-${Date.now()}@example.com`;

  await measure("1 cold load and sign-in", async () => {
    await page.goto("/");
    await expect(page.getByLabel("Email")).toBeVisible();
    await page.getByLabel("Email").fill(email);
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByTestId("signed-in")).toContainText(email);
  });

  await measure("2 vault consent", async () => {
    await page.goto("/vault");
    await expect(page.getByTestId("consent-gate")).toBeVisible();
    await page
      .getByRole("button", { name: "Allow document processing" })
      .click();
    await expect(page.getByLabel("Document file")).toBeVisible();
  });

  await measure("3 upload two PDFs", async () => {
    const documents = [
      { name: "income.pdf", buffer: makeTextPdf(INCOME_LINES) },
      { name: "identity.pdf", buffer: makeTextPdf(IDENTITY_LINES) },
    ];
    for (const document of documents) {
      await page.getByLabel("Document file").setInputFiles({
        name: document.name,
        mimeType: "application/pdf",
        buffer: document.buffer,
      });
      await page.getByRole("button", { name: "Upload document" }).click();
      await expect(
        page.getByTestId("document-row").filter({ hasText: document.name }),
      ).toContainText("Ready", { timeout: 120_000 });
    }
    await expect(page.getByTestId("document-row")).toHaveCount(2);
  });

  if (process.env.RINAVI_LOW_BANDWIDTH_LARGE === "1") {
    await measure("3b upload a 5 MB PDF", async () => {
      const base = makeTextPdf(INCOME_LINES);
      const padding = Buffer.from(
        "\n%" + "x".repeat(5 * 1024 * 1024),
        "latin1",
      );
      await page.getByLabel("Document file").setInputFiles({
        name: "large.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.concat([base, padding]),
      });
      await page.getByRole("button", { name: "Upload document" }).click();
      await expect(
        page.getByTestId("document-row").filter({ hasText: "large.pdf" }),
      ).toContainText("Ready", { timeout: 120_000 });
    });
  }

  await measure("4 profile promote and confirm", async () => {
    await promoteAndConfirmProfile(page);
  });

  // Completion requires `locker.tracking` as well as preparation (since #211),
  // so tracking is allowed before the draft is finished, not on the case page
  // after it. Measured as its own step so its cost stays visible.
  await measure("4b application tracking consent", async () => {
    await allowTracking(page);
  });

  await measure("5 applications consent and create draft", async () => {
    await openNewDraft(page);
  });

  await measure("6 fill and complete draft", async () => {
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
    await page.getByTestId("complete-draft").click();
    await expect(page).toHaveURL(/\/locker\/[^/]+$/);
  });

  await measure("7 case and packet", async () => {
    await expect(page.getByTestId("packet-link")).toBeVisible();
    await page.getByTestId("packet-link").click();
    await expect(page.getByTestId("packet-print")).toBeVisible();
  });

  const reflow = await page.evaluate(() => ({
    innerWidth: window.innerWidth,
    scrollWidth: document.documentElement.scrollWidth,
  }));

  const output = {
    measuredAt: new Date().toISOString(),
    profile: {
      viewport: "360x640",
      latencyMs: 400,
      downloadThroughputBps: 62_500,
      uploadThroughputBps: 62_500,
    },
    steps: results,
    uploads,
    totalMs: results.reduce((sum, row) => sum + row.durationMs, 0),
    totalBytes: results.reduce((sum, row) => sum + row.bytes, 0),
    totalRequests: results.reduce((sum, row) => sum + row.requests, 0),
    totalUploadBytes: results.reduce((sum, row) => sum + row.uploadBytes, 0),
    packetReflow: reflow,
  };

  writeFileSync(
    path.resolve(process.cwd(), "test-results", "low-bandwidth-results.json"),
    JSON.stringify(output, null, 2),
  );
  console.log(JSON.stringify(output, null, 2));
});
