import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DocumentRecord } from "@/lib/vault";

import { DELETE_DOCUMENT_CONFIRMATION, VaultPage } from "./VaultPage";
import { UPLOAD_MESSAGES } from "./uploadMessages";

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
      "could not complete or confirm this upload",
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

    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));

    expect(await screen.findByTestId("vault-empty")).toBeInTheDocument();
    expect(confirmSpy).toHaveBeenCalledWith(DELETE_DOCUMENT_CONFIRMATION);
  });

  it("says in the delete confirmation what is deleted and what stays", () => {
    const text = DELETE_DOCUMENT_CONFIRMATION;

    expect(text).toMatch(/document and the information RINAVI read from it will be deleted/);
    expect(text).toMatch(/Profile values already saved from it.*will stay/);
    expect(text).toContain('marked "Needs re-check"');
    expect(text).toMatch(/correct or remove them separately on your profile page/);
    expect(text).toMatch(/cannot be undone/);
    // Deleting the document must not be described as deleting profile values.
    expect(text).not.toMatch(/profile values (will be|are) deleted/i);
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

    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));

    expect(deleteHandler).not.toHaveBeenCalled();
    expect(screen.getByTestId("document-row")).toBeInTheDocument();
  });
  describe("when an upload does not succeed", () => {
    function chooseFile(name = "certificate.txt", content = "x") {
      fireEvent.change(screen.getByLabelText("Document file"), {
        target: { files: [new File([content], name, { type: "text/plain" })] },
      });
      fireEvent.click(screen.getByRole("button", { name: "Upload document" }));
    }

    const isUpload = (init?: RequestInit) => init?.method === "POST";

    it("explains an empty file instead of listing the supported types", async () => {
      mockApi([
        ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
        [
          "/api/v1/vault/documents",
          (init) =>
            isUpload(init) ? jsonResponse({ detail: "File is empty" }, 422) : jsonResponse([]),
        ],
      ]);
      render(<VaultPage />);
      await screen.findByLabelText("Document file");

      chooseFile("empty.txt", "");

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent(UPLOAD_MESSAGES.empty);
      expect(alert).not.toHaveTextContent("Supported types");
      expect(screen.queryByTestId("document-row")).toBeNull();
    });

    it("still lists the supported types for an unsupported file", async () => {
      mockApi([
        ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
        [
          "/api/v1/vault/documents",
          (init) =>
            isUpload(init)
              ? jsonResponse({ detail: "Supported types: PDF, PNG, JPEG, TXT" }, 415)
              : jsonResponse([]),
        ],
      ]);
      render(<VaultPage />);
      await screen.findByLabelText("Document file");

      chooseFile("notes.docx");

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Supported types: PDF, PNG, JPEG, TXT.",
      );
    });

    it("reports a lost connection as unconfirmed and shows what the server holds", async () => {
      // The request failed from the browser's side, but the server had in fact
      // stored the file: the refreshed list must show it, and the message must
      // not have said it was not saved.
      let uploadAttempted = false;
      mockApi([
        ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
        [
          "/api/v1/vault/documents",
          (init) => {
            if (isUpload(init)) {
              uploadAttempted = true;
              throw new TypeError("Failed to fetch");
            }
            return jsonResponse(uploadAttempted ? [documentRecord()] : []);
          },
        ],
      ]);
      render(<VaultPage />);
      await screen.findByLabelText("Document file");
      expect(screen.getByTestId("vault-empty")).toBeInTheDocument();

      chooseFile();

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent(UPLOAD_MESSAGES.noConnection);
      expect(alert).toHaveTextContent("Check your document list before trying again");
      expect(alert).not.toHaveTextContent(/not saved|nothing was saved/i);
      expect(await screen.findByTestId("document-row")).toHaveTextContent("certificate.txt");
      expect(screen.queryByTestId("vault-notice")).toBeNull();
    });

    it("keeps the list as it was when the refresh cannot reach the server either", async () => {
      mockApi([
        ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
        [
          "/api/v1/vault/documents",
          (init) => {
            if (isUpload(init)) throw new TypeError("Failed to fetch");
            if (screen.queryByRole("alert")) throw new TypeError("Failed to fetch");
            return jsonResponse([documentRecord({ id: "d9", original_filename: "kept.txt" })]);
          },
        ],
      ]);
      render(<VaultPage />);
      await screen.findByTestId("document-row");

      chooseFile();

      expect(await screen.findByRole("alert")).toHaveTextContent(UPLOAD_MESSAGES.noConnection);
      expect(screen.getByTestId("document-row")).toHaveTextContent("kept.txt");
    });

    it("tells a timeout from a refused connection", async () => {
      mockApi([
        ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
        [
          "/api/v1/vault/documents",
          (init) => {
            if (isUpload(init)) throw new DOMException("timed out", "AbortError");
            return jsonResponse([]);
          },
        ],
      ]);
      render(<VaultPage />);
      await screen.findByLabelText("Document file");

      chooseFile();

      expect(await screen.findByRole("alert")).toHaveTextContent(UPLOAD_MESSAGES.noReply);
    });

    it.each([
      [500, UPLOAD_MESSAGES.serverProblem, true],
      [503, UPLOAD_MESSAGES.serverProblem, true],
      [401, UPLOAD_MESSAGES.signedOut, false],
      [429, UPLOAD_MESSAGES.tooMany, false],
      [413, UPLOAD_MESSAGES.tooLarge, false],
    ])("answers HTTP %i with the right guidance", async (status, expected, unconfirmed) => {
      mockApi([
        ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
        [
          "/api/v1/vault/documents",
          (init) =>
            isUpload(init)
              ? jsonResponse({ detail: "internal detail that must stay hidden" }, status)
              : jsonResponse([]),
        ],
      ]);
      render(<VaultPage />);
      await screen.findByLabelText("Document file");

      chooseFile();

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent(expected);
      expect(alert).not.toHaveTextContent("internal detail");
      expect(alert.textContent?.includes("may or may not have been saved")).toBe(unconfirmed);
    });

    it("returns to the consent gate on 403 and keeps the consent boundary", async () => {
      mockApi([
        ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
        [
          "/api/v1/vault/documents",
          (init) =>
            isUpload(init)
              ? jsonResponse({ detail: "Active consent required for documents.processing" }, 403)
              : jsonResponse([]),
        ],
      ]);
      render(<VaultPage />);
      await screen.findByLabelText("Document file");

      chooseFile();

      expect(await screen.findByTestId("consent-gate")).toBeInTheDocument();
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("clears the message and shows the document when a retry succeeds", async () => {
      let attempt = 0;
      mockApi([
        ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
        [
          "/api/v1/vault/documents",
          (init) => {
            if (!isUpload(init)) return jsonResponse([]);
            attempt += 1;
            if (attempt === 1) throw new TypeError("Failed to fetch");
            return jsonResponse(documentRecord(), 201);
          },
        ],
      ]);
      render(<VaultPage />);
      await screen.findByLabelText("Document file");

      chooseFile();
      expect(await screen.findByRole("alert")).toHaveTextContent(UPLOAD_MESSAGES.noConnection);

      chooseFile();

      expect(await screen.findByTestId("document-row")).toHaveTextContent("certificate.txt");
      expect(screen.queryByRole("alert")).toBeNull();
      expect(await screen.findByTestId("vault-notice")).toHaveTextContent("Ready to use");
    });
  });
});
