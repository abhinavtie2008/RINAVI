import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DocumentRecord } from "@/lib/vault";

import { VaultPage } from "./VaultPage";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function documentRecord(overrides: Partial<DocumentRecord> = {}): DocumentRecord {
  return {
    id: "d1",
    original_filename: "certificate.txt",
    content_type: "text/plain",
    size_bytes: 42,
    status: "processed",
    classification: "income",
    note: null,
    created_at: "2026-11-12T00:00:00",
    processed_at: "2026-11-12T00:00:01",
    ...overrides,
  };
}

const ACTIVE_GRANT = {
  id: "g1",
  purpose: "documents.processing",
  policy_version: "1.0",
  granted_at: "2026-11-12T00:00:00",
  withdrawn_at: null,
};

function mockApi(
  handlers: Array<[suffix: string, handler: (init?: RequestInit) => Response]>
) {
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const url = String(input);
    const match = handlers.find(([suffix]) => url.endsWith(suffix));
    if (!match) {
      return jsonResponse({}, 404);
    }
    return match[1](init);
  });
}

describe("VaultPage", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it("shows the consent gate when document processing is not allowed", async () => {
    mockApi([["/api/v1/consent/grants", () => jsonResponse([])]]);

    render(<VaultPage />);

    expect(await screen.findByTestId("consent-gate")).toBeInTheDocument();
    expect(screen.queryByLabelText("Document file")).not.toBeInTheDocument();
  });

  it("grants consent and reveals an empty vault", async () => {
    mockApi([
      [
        "/api/v1/consent/grants",
        (init) =>
          init?.method === "POST" ? jsonResponse(ACTIVE_GRANT, 201) : jsonResponse([]),
      ],
      ["/api/v1/vault/documents", () => jsonResponse([])],
    ]);

    render(<VaultPage />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Allow document processing" })
    );

    expect(await screen.findByTestId("vault-empty")).toBeInTheDocument();
  });

  it("uploads a file and lists the processed document", async () => {
    const uploaded = documentRecord();
    mockApi([
      ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
      [
        "/api/v1/vault/documents",
        (init) =>
          init?.method === "POST" ? jsonResponse(uploaded, 201) : jsonResponse([]),
      ],
    ]);

    render(<VaultPage />);

    const input = await screen.findByLabelText("Document file");
    expect(input).toHaveAccessibleDescription(/has no image text recognition/);
    fireEvent.change(input, {
      target: {
        files: [
          new File(["Name: Asha Devi"], "certificate.txt", { type: "text/plain" }),
        ],
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Upload document" }));

    const row = await screen.findByTestId("document-row");
    expect(row).toHaveTextContent("certificate.txt");
    expect(row).toHaveTextContent("Ready");
    expect(fetch).toHaveBeenCalledWith(
      "http://localhost:8000/api/v1/vault/documents",
      expect.objectContaining({ method: "POST", credentials: "include" })
    );
    const uploadCall = vi
      .mocked(fetch)
      .mock.calls.find(([, init]) => init?.method === "POST");
    expect(uploadCall?.[1]?.body).toBeInstanceOf(FormData);
    expect(uploadCall?.[1]?.headers).toBeUndefined();
  });

  it("clears the staged file after a failed upload so the picker and button agree", async () => {
    mockApi([
      ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
      [
        "/api/v1/vault/documents",
        (init) =>
          init?.method === "POST"
            ? jsonResponse({ detail: "boom" }, 500)
            : jsonResponse([]),
      ],
    ]);

    render(<VaultPage />);

    const input = await screen.findByLabelText("Document file");
    fireEvent.change(input, {
      target: {
        files: [new File(["x"], "certificate.txt", { type: "text/plain" })],
      },
    });
    const button = screen.getByRole("button", { name: "Upload document" });
    expect(button).toBeEnabled();
    fireEvent.click(button);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Something went wrong on our side. Try again in a moment."
    );
    expect(screen.getByRole("button", { name: "Upload document" })).toBeDisabled();
  });

  it("explains an image that needs OCR without showing the internal note", async () => {
    const uploaded = documentRecord({
      id: "d2",
      original_filename: "scan.png",
      content_type: "image/png",
      status: "needs_attention",
      classification: null,
      note: "ocr_not_configured",
      processed_at: null,
    });
    mockApi([
      ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
      [
        "/api/v1/vault/documents",
        (init) =>
          init?.method === "POST" ? jsonResponse(uploaded, 201) : jsonResponse([]),
      ],
    ]);

    render(<VaultPage />);

    const input = await screen.findByLabelText("Document file");
    fireEvent.change(input, {
      target: {
        files: [new File(["image"], "scan.png", { type: "image/png" })],
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Upload document" }));

    const row = await screen.findByTestId("document-row");
    expect(row).toHaveTextContent("scan.png");
    expect(row).toHaveTextContent("Needs attention");
    expect(row).toHaveTextContent(
      "Image text recognition is not configured"
    );
    expect(row).not.toHaveTextContent("ocr_not_configured");
    expect(await screen.findByTestId("vault-notice")).toHaveTextContent(
      "Image text recognition is not configured"
    );
  });

  it("deletes a document and removes it from the list", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    mockApi([
      ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
      ["/api/v1/vault/documents/d1", () => new Response(null, { status: 204 })],
      ["/api/v1/vault/documents", () => jsonResponse([documentRecord()])],
    ]);

    render(<VaultPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Delete certificate.txt" }));

    expect(await screen.findByTestId("vault-empty")).toBeInTheDocument();
    expect(confirmSpy).toHaveBeenCalledWith(
      "Delete this document? This cannot be undone."
    );
  });

  it("keeps the document when the delete confirmation is declined", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const deleteHandler = vi.fn(() => new Response(null, { status: 204 }));
    mockApi([
      ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
      ["/api/v1/vault/documents/d1", deleteHandler],
      ["/api/v1/vault/documents", () => jsonResponse([documentRecord()])],
    ]);

    render(<VaultPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Delete certificate.txt" }));

    expect(deleteHandler).not.toHaveBeenCalled();
    expect(screen.getByTestId("document-row")).toBeInTheDocument();
  });
  describe("upload clarity", () => {
    it("states the formats, the limits, the missing image reading and the Assist-only boundary", async () => {
      mockApi([
        ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
        ["/api/v1/vault/documents", () => jsonResponse([])],
      ]);

      render(<VaultPage />);

      const guidance = await screen.findByTestId("upload-guidance");
      expect(guidance).toHaveTextContent("text-based PDF (up to 100 pages) or a TXT file");
      expect(guidance).toHaveTextContent("up to 10 MB");
      expect(guidance).toHaveTextContent("has no image text recognition");
      expect(guidance).toHaveTextContent("a scanned PDF cannot be read either");
      expect(guidance).toHaveTextContent("does not submit anything");
      expect(screen.getByLabelText("Document file")).toHaveAccessibleDescription(
        /up to 10 MB/
      );
    });

    it("refuses a file over 10 MB before sending it, and ties the message to the picker", async () => {
      mockApi([
        ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
        ["/api/v1/vault/documents", () => jsonResponse([])],
      ]);

      render(<VaultPage />);

      const input = await screen.findByLabelText("Document file");
      const big = new File(["x"], "big.pdf", { type: "application/pdf" });
      Object.defineProperty(big, "size", { value: 10 * 1024 * 1024 + 1 });
      fireEvent.change(input, { target: { files: [big] } });

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "That file is larger than 10 MB. Choose a smaller PDF or TXT file."
      );
      expect(screen.getByRole("button", { name: "Upload document" })).toBeDisabled();
      expect(input).toHaveAttribute("aria-invalid", "true");
      expect(input).toHaveAccessibleDescription(/larger than 10 MB/);
      expect(
        vi.mocked(fetch).mock.calls.some(([, init]) => init?.method === "POST")
      ).toBe(false);
    });

    it("refuses an empty file and clears the message when a good file is chosen", async () => {
      mockApi([
        ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
        ["/api/v1/vault/documents", () => jsonResponse([])],
      ]);

      render(<VaultPage />);

      const input = await screen.findByLabelText("Document file");
      fireEvent.change(input, {
        target: { files: [new File([], "empty.txt", { type: "text/plain" })] },
      });
      expect(await screen.findByRole("alert")).toHaveTextContent("That file is empty.");

      fireEvent.change(input, {
        target: { files: [new File(["Name: Asha"], "ok.txt", { type: "text/plain" })] },
      });
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(input).toHaveAttribute("aria-invalid", "false");
      expect(screen.getByRole("button", { name: "Upload document" })).toBeEnabled();
    });
  });

  describe("processing feedback", () => {
    it("announces that the file is uploading and being read, then reports the result", async () => {
      let finish: (response: Response) => void = () => {};
      const pending = new Promise<Response>((resolve) => {
        finish = resolve;
      });
      vi.mocked(fetch).mockImplementation(async (input, init) => {
        const url = String(input);
        if (url.endsWith("/api/v1/consent/grants")) return jsonResponse([ACTIVE_GRANT]);
        if (init?.method === "POST") return pending;
        return jsonResponse([]);
      });

      render(<VaultPage />);

      const input = await screen.findByLabelText("Document file");
      fireEvent.change(input, {
        target: {
          files: [new File(["Name: Asha"], "certificate.txt", { type: "text/plain" })],
        },
      });
      fireEvent.click(screen.getByRole("button", { name: "Upload document" }));

      const progress = await screen.findByTestId("upload-progress");
      expect(progress).toHaveAttribute("role", "status");
      expect(progress).toHaveTextContent("Uploading and reading certificate.txt");
      expect(screen.getByRole("button", { name: "Upload document" })).toBeDisabled();

      finish(jsonResponse(documentRecord(), 201));

      expect(await screen.findByTestId("vault-notice")).toHaveTextContent(
        'Uploaded certificate.txt. Ready to use. Open "What RINAVI read" to check the values.'
      );
      expect(screen.queryByTestId("upload-progress")).not.toBeInTheDocument();
    });

    it("tells the citizen not to upload again while a row is still being read", async () => {
      mockApi([
        ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
        [
          "/api/v1/vault/documents",
          () => jsonResponse([documentRecord({ status: "processing", processed_at: null })]),
        ],
      ]);

      render(<VaultPage />);

      const status = await screen.findByTestId("document-status");
      expect(status).toHaveTextContent("Processing — still being read.");
      expect(status).toHaveTextContent("do not upload it again");
      expect(screen.queryByRole("button", { name: /What RINAVI read/ })).not.toBeInTheDocument();
    });
  });

  describe("error recovery", () => {
    function failUpload(respond: () => Promise<Response>) {
      vi.mocked(fetch).mockImplementation(async (input, init) => {
        const url = String(input);
        if (url.endsWith("/api/v1/consent/grants")) return jsonResponse([ACTIVE_GRANT]);
        if (init?.method === "POST") return respond();
        return jsonResponse([]);
      });
    }

    async function chooseAndUpload() {
      const input = await screen.findByLabelText("Document file");
      fireEvent.change(input, {
        target: {
          files: [new File(["x"], "certificate.txt", { type: "text/plain" })],
        },
      });
      fireEvent.click(screen.getByRole("button", { name: "Upload document" }));
    }

    it.each([
      [401, "Your session has ended. Sign in again"],
      [413, "larger than 10 MB. Choose a smaller PDF or TXT file."],
      [415, "cannot use this type of file. Upload a text-based PDF or a TXT file."],
      [429, "Too many uploads in a short time. Wait a minute"],
      [503, "Something went wrong on our side. Try again in a moment."],
      [400, "The upload was not accepted. Try again, or try a different file."],
    ])("explains a %i response with the next step", async (status, expected) => {
      failUpload(async () => jsonResponse({ detail: "internal detail" }, status));

      render(<VaultPage />);
      await chooseAndUpload();

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent(expected);
      expect(alert).not.toHaveTextContent("internal detail");
      expect(screen.getByRole("button", { name: "Upload document" })).toBeDisabled();
    });

    it("explains a dropped connection and warns the file may already have arrived", async () => {
      failUpload(async () => {
        throw new TypeError("Failed to fetch");
      });

      render(<VaultPage />);
      await chooseAndUpload();

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("Could not reach RINAVI. Check your connection");
      expect(alert).toHaveTextContent("the file may already have arrived");
    });

    it("explains an upload that ran out of time", async () => {
      failUpload(async () => {
        throw new DOMException("The operation was aborted.", "AbortError");
      });

      render(<VaultPage />);
      await chooseAndUpload();

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("The upload took too long and was stopped.");
      expect(alert).toHaveTextContent("reload this page and look in your list before trying again");
    });

    it("returns to the consent gate when the upload is refused for missing consent", async () => {
      failUpload(async () =>
        jsonResponse({ detail: "Active consent required for documents.processing" }, 403)
      );

      render(<VaultPage />);
      await chooseAndUpload();

      expect(await screen.findByTestId("consent-gate")).toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it.each([
      ["no_text_layer", "A scanned PDF is a picture of text"],
      ["no_fields_detected", 'lines written as "Label: value"'],
      ["page_limit_exceeded", "more than 100 pages. Split it"],
      ["text_limit_exceeded", "more text than RINAVI can read"],
      ["parse_timeout", "took too long. Try a smaller or text-based PDF."],
      ["extraction_failed: ParserCrashed", "Save it again as a text-based PDF or TXT"],
      ["content_unavailable", "Delete it and upload it again."],
    ])("gives a next step for the %s note without showing the code", async (note, expected) => {
      mockApi([
        ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
        [
          "/api/v1/vault/documents",
          () =>
            jsonResponse([
              documentRecord({ status: "needs_attention", classification: null, note }),
            ]),
        ],
      ]);

      render(<VaultPage />);

      const status = await screen.findByTestId("document-status");
      expect(status).toHaveTextContent("Needs attention —");
      expect(status).toHaveTextContent(expected);
      expect(status).not.toHaveTextContent(note);
      expect(screen.queryByRole("button", { name: /What RINAVI read/ })).not.toBeInTheDocument();
    });
  });

  describe("extraction transparency", () => {
    const FIELDS = [
      { id: "f1", field_key: "full_name", value: "SPECIMEN Asha Devi", confidence: "high", locator: "line 1" },
      { id: "f2", field_key: "annual_income", value: "1,20,000 per year", confidence: "low", locator: "line 4" },
    ];

    function mockWithFields(respond: () => Response) {
      mockApi([
        ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
        ["/api/v1/vault/documents/d1/fields", respond],
        ["/api/v1/vault/documents", () => jsonResponse([documentRecord()])],
      ]);
    }

    it("shows nothing until asked, then lists each value with its line and confidence", async () => {
      mockWithFields(() => jsonResponse(FIELDS));

      render(<VaultPage />);

      const toggle = await screen.findByRole("button", {
        name: "What RINAVI read from certificate.txt",
      });
      expect(toggle).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByTestId("extracted-fields")).not.toBeInTheDocument();

      fireEvent.click(toggle);

      const panel = await screen.findByTestId("extracted-fields");
      expect(toggle).toHaveAttribute("aria-expanded", "true");
      expect(toggle).toHaveAttribute("aria-controls", panel.id);
      expect(panel).toHaveAccessibleName("Values read from certificate.txt");
      expect(await screen.findByTestId("fields-summary")).toHaveTextContent(
        "2 values read. 1 is low confidence — check that one first."
      );
      expect(panel).toHaveTextContent("does not submit anything");

      const [name, income] = screen.getAllByTestId("extracted-field");
      expect(name).toHaveTextContent("Full name");
      expect(name).toHaveTextContent("SPECIMEN Asha Devi");
      expect(name).toHaveTextContent("Read from line 1 · High confidence");
      expect(income).toHaveTextContent("Annual income");
      expect(income).toHaveTextContent("1,20,000 per year");
      expect(income).toHaveTextContent(
        "Read from line 4 · Low confidence — check it against the document"
      );

      fireEvent.click(toggle);
      expect(screen.queryByTestId("extracted-fields")).not.toBeInTheDocument();
      expect(toggle).toHaveAttribute("aria-expanded", "false");
    });

    it("recovers from a failed load with a retry button", async () => {
      let attempts = 0;
      mockWithFields(() => {
        attempts += 1;
        return attempts === 1 ? jsonResponse({}, 500) : jsonResponse(FIELDS);
      });

      render(<VaultPage />);

      fireEvent.click(
        await screen.findByRole("button", { name: /What RINAVI read from/ })
      );

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("Could not load the values for this document.");

      fireEvent.click(within(screen.getByTestId("extracted-fields")).getByRole("button", { name: "Try again" }));

      expect(await screen.findAllByTestId("extracted-field")).toHaveLength(2);
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
  });
  describe("reading a document again", () => {
    const FAILED = documentRecord({
      status: "needs_attention",
      classification: null,
      note: "extraction_failed: ParserCrashed",
      processed_at: null,
    });

    function mockRetry(respond: () => Response | Promise<Response>) {
      vi.mocked(fetch).mockImplementation(async (input, init) => {
        const url = String(input);
        if (url.endsWith("/api/v1/consent/grants")) return jsonResponse([ACTIVE_GRANT]);
        if (url.endsWith("/api/v1/vault/documents/d1/retry")) {
          expect(init?.method).toBe("POST");
          return respond();
        }
        return jsonResponse([FAILED]);
      });
    }

    it.each([
      ["extraction_failed: ParserCrashed", true],
      ["parse_timeout", true],
      ["ocr_not_configured", false],
      ["no_text_layer", false],
      ["no_fields_detected", false],
      ["page_limit_exceeded", false],
      ["text_limit_exceeded", false],
      ["content_unavailable", false],
    ])("offers a retry for %s only when it could help: %s", async (note, offered) => {
      mockApi([
        ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
        [
          "/api/v1/vault/documents",
          () => jsonResponse([documentRecord({ status: "needs_attention", classification: null, note })]),
        ],
      ]);

      render(<VaultPage />);

      await screen.findByTestId("document-row");
      expect(
        screen.queryByRole("button", { name: "Try reading again: certificate.txt" }) !== null
      ).toBe(offered);
    });

    it("never offers a retry for a document that is ready", async () => {
      mockApi([
        ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
        ["/api/v1/vault/documents", () => jsonResponse([documentRecord()])],
      ]);

      render(<VaultPage />);

      await screen.findByTestId("document-row");
      expect(screen.queryByRole("button", { name: /Try reading again/ })).not.toBeInTheDocument();
    });

    it("announces the retry, then shows the document as ready with the values on offer", async () => {
      let finish: (response: Response) => void = () => {};
      mockRetry(
        () =>
          new Promise<Response>((resolve) => {
            finish = resolve;
          })
      );

      render(<VaultPage />);

      fireEvent.click(
        await screen.findByRole("button", { name: "Try reading again: certificate.txt" })
      );

      const progress = await screen.findByTestId("retry-progress");
      expect(progress).toHaveAttribute("role", "status");
      expect(progress).toHaveTextContent("Reading certificate.txt again.");
      expect(screen.getByRole("button", { name: "Delete certificate.txt" })).toBeDisabled();

      finish(jsonResponse(documentRecord(), 200));

      expect(await screen.findByTestId("vault-notice")).toHaveTextContent(
        'Read certificate.txt. Ready to use. Open "What RINAVI read" to check the values.'
      );
      expect(screen.getByTestId("document-status")).toHaveTextContent("Ready");
      expect(screen.queryByTestId("retry-progress")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Try reading again/ })).not.toBeInTheDocument();
      expect(screen.getAllByTestId("document-row")).toHaveLength(1);
      expect(
        screen.getByRole("button", { name: "What RINAVI read from certificate.txt" })
      ).toBeInTheDocument();
    });

    it("says so when the file still cannot be read, and keeps the row", async () => {
      mockRetry(() =>
        jsonResponse(documentRecord({ status: "needs_attention", classification: null, note: "parse_timeout" }))
      );

      render(<VaultPage />);

      fireEvent.click(
        await screen.findByRole("button", { name: "Try reading again: certificate.txt" })
      );

      expect(await screen.findByTestId("vault-notice")).toHaveTextContent(
        "certificate.txt still needs attention: Reading this PDF took too long."
      );
      expect(screen.getByTestId("document-status")).toHaveTextContent("Needs attention");
    });

    it.each([
      [500, "RINAVI could not read the file again."],
      [429, "Too many requests in a short time."],
      [404, "no longer in your vault"],
      [401, "Your session has ended."],
    ])("explains a %i response to a retry", async (status, expected) => {
      mockRetry(() => jsonResponse({ detail: "internal detail" }, status));

      render(<VaultPage />);

      fireEvent.click(
        await screen.findByRole("button", { name: "Try reading again: certificate.txt" })
      );

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent(expected);
      expect(alert).not.toHaveTextContent("internal detail");
      expect(screen.getByTestId("document-status")).toHaveTextContent("Needs attention");
    });

    it("explains a dropped connection during a retry", async () => {
      mockRetry(() => {
        throw new TypeError("Failed to fetch");
      });

      render(<VaultPage />);

      fireEvent.click(
        await screen.findByRole("button", { name: "Try reading again: certificate.txt" })
      );

      expect(await screen.findByRole("alert")).toHaveTextContent("Could not reach RINAVI.");
    });

    it("returns to the consent gate when the retry is refused for missing consent", async () => {
      mockRetry(() => jsonResponse({ detail: "Active consent required" }, 403));

      render(<VaultPage />);

      fireEvent.click(
        await screen.findByRole("button", { name: "Try reading again: certificate.txt" })
      );

      expect(await screen.findByTestId("consent-gate")).toBeInTheDocument();
    });
  });

  describe("loading the vault", () => {
    it("shows an error with Try again, not the consent gate or an empty list, when the load fails", async () => {
      let attempts = 0;
      vi.mocked(fetch).mockImplementation(async (input) => {
        const url = String(input);
        if (url.endsWith("/api/v1/consent/grants")) {
          attempts += 1;
          if (attempts === 1) throw new TypeError("Failed to fetch");
          return jsonResponse([ACTIVE_GRANT]);
        }
        return jsonResponse([documentRecord()]);
      });

      render(<VaultPage />);

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent(
        "Could not load your vault. Check your connection, then try again."
      );
      expect(screen.queryByTestId("consent-gate")).not.toBeInTheDocument();
      expect(screen.queryByTestId("vault-empty")).not.toBeInTheDocument();
      expect(screen.queryByLabelText("Document file")).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Try again" }));

      expect(await screen.findByTestId("document-row")).toHaveTextContent("certificate.txt");
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("says the session has ended when the load is refused as unauthenticated", async () => {
      mockApi([["/api/v1/consent/grants", () => jsonResponse({ detail: "Not authenticated" }, 401)]]);

      render(<VaultPage />);

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Your session has ended. Sign in again, then reload this page."
      );
    });
  });
});
