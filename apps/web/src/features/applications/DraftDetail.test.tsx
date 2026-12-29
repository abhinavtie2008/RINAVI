import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { caseRecord } from "@/features/locker/caseFixtures";

import { DraftDetail } from "./DraftDetail";
import { draftRecord } from "./draftFixtures";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function mockApi(
  handlers: Array<[suffix: string, handler: (init?: RequestInit) => Response]>,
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

describe("DraftDetail", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
    window.sessionStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("locks profile values and shows the submission notice", async () => {
    mockApi([
      ["/api/v1/applications/drafts/draft-1", () => jsonResponse(draftRecord())],
      ["/api/v1/vault/documents", () => jsonResponse([])],
    ]);

    render(<DraftDetail draftId="draft-1" />);

    expect(await screen.findByLabelText("Applicant name *")).toBeDisabled();
    expect(screen.getByTestId("submission-notice")).toHaveTextContent(
      "review only",
    );
  });

  it("keeps the draft visible when the vault cannot be listed", async () => {
    mockApi([
      ["/api/v1/applications/drafts/draft-1", () => jsonResponse(draftRecord())],
      [
        "/api/v1/vault/documents",
        () => jsonResponse({ detail: "consent required" }, 403),
      ],
    ]);

    render(<DraftDetail draftId="draft-1" />);

    expect(await screen.findByTestId("submission-notice")).toHaveTextContent(
      "review only",
    );
    expect(screen.queryByTestId("draft-error")).not.toBeInTheDocument();
  });

  it("removes a document from the group it was clicked under only", async () => {
    mockApi([
      [
        "/api/v1/applications/drafts/draft-1",
        () =>
          jsonResponse(
            draftRecord({ document_links: { income_evidence: ["doc-1"] } }),
          ),
      ],
      ["/api/v1/vault/documents", () => jsonResponse([])],
      [
        "/api/v1/applications/drafts/draft-1/documents/doc-1?group_id=income_evidence",
        () => jsonResponse(draftRecord()),
      ],
    ]);

    render(<DraftDetail draftId="draft-1" />);

    fireEvent.click(await screen.findByRole("button", { name: "Remove" }));

    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Remove" })).not.toBeInTheDocument(),
    );
    const deleteCall = vi
      .mocked(fetch)
      .mock.calls.find(([, init]) => init?.method === "DELETE");
    expect(String(deleteCall?.[0])).toContain("?group_id=income_evidence");
  });

  it("titles the page with the service name", async () => {
    mockApi([
      ["/api/v1/applications/drafts/draft-1", () => jsonResponse(draftRecord())],
      ["/api/v1/vault/documents", () => jsonResponse([])],
    ]);

    render(<DraftDetail draftId="draft-1" />);

    await screen.findByLabelText("Applicant name *");
    await waitFor(() =>
      expect(document.title).toBe("Income Certificate (Delhi) · RINAVI"),
    );
  });

  it("shows validation issues returned by the API", async () => {
    const draft = draftRecord({
      validation: [
        {
          code: "field_required",
          field_id: "purpose",
          group_id: null,
          document_id: null,
          message: "This field is required.",
        },
      ],
    });
    mockApi([
      ["/api/v1/applications/drafts/draft-1", () => jsonResponse(draft)],
      ["/api/v1/vault/documents", () => jsonResponse([])],
    ]);

    render(<DraftDetail draftId="draft-1" />);

    expect(await screen.findByText("This field is required.")).toBeInTheDocument();
  });

  it("previews the export text", async () => {
    mockApi([
      ["/api/v1/applications/drafts/draft-1", () => jsonResponse(draftRecord())],
      ["/api/v1/vault/documents", () => jsonResponse([])],
      [
        "/api/v1/applications/drafts/draft-1/export",
        () =>
          jsonResponse({
            text: "RINAVI — application draft (NOT a submission)",
          }),
      ],
    ]);

    render(<DraftDetail draftId="draft-1" />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Preview final draft" }),
    );

    expect(await screen.findByTestId("export-text")).toHaveTextContent(
      "NOT a submission",
    );
  });

  it("updates the declaration from the checkbox", async () => {
    mockApi([
      ["/api/v1/applications/drafts/draft-1", () => jsonResponse(draftRecord())],
      ["/api/v1/vault/documents", () => jsonResponse([])],
      [
        "/api/v1/applications/drafts/draft-1/declaration",
        () => jsonResponse(draftRecord({ declaration_confirmed: true })),
      ],
    ]);

    render(<DraftDetail draftId="draft-1" />);

    fireEvent.click(await screen.findByRole("checkbox"));

    await waitFor(() => expect(screen.getByRole("checkbox")).toBeChecked());
  });

  it("shows the finish button when the draft has no issues", async () => {
    mockApi([
      ["/api/v1/applications/drafts/draft-1", () => jsonResponse(draftRecord())],
      ["/api/v1/vault/documents", () => jsonResponse([])],
    ]);

    render(<DraftDetail draftId="draft-1" />);

    expect(await screen.findByTestId("complete-draft")).toBeInTheDocument();
  });

  it("hides the finish button when issues remain", async () => {
    const draft = draftRecord({
      validation: [
        {
          code: "field_required",
          field_id: "purpose",
          group_id: null,
          document_id: null,
          message: "This field is required.",
        },
      ],
    });
    mockApi([
      ["/api/v1/applications/drafts/draft-1", () => jsonResponse(draft)],
      ["/api/v1/vault/documents", () => jsonResponse([])],
    ]);

    render(<DraftDetail draftId="draft-1" />);

    await screen.findByText("This field is required.");
    expect(screen.queryByTestId("complete-draft")).not.toBeInTheDocument();
  });

  it("completes the draft and opens the locker case", async () => {
    mockApi([
      ["/api/v1/applications/drafts/draft-1", () => jsonResponse(draftRecord())],
      ["/api/v1/vault/documents", () => jsonResponse([])],
      [
        "/api/v1/applications/drafts/draft-1/complete",
        () => jsonResponse(caseRecord()),
      ],
    ]);

    render(<DraftDetail draftId="draft-1" />);

    fireEvent.click(await screen.findByTestId("complete-draft"));

    await waitFor(() => expect(push).toHaveBeenCalledWith("/locker/case-1"));
  });

  it("explains the tracking consent needed to finish", async () => {
    mockApi([
      ["/api/v1/applications/drafts/draft-1", () => jsonResponse(draftRecord())],
      ["/api/v1/vault/documents", () => jsonResponse([])],
      [
        "/api/v1/applications/drafts/draft-1/complete",
        () =>
          jsonResponse(
            { detail: "Active consent required for locker.tracking" },
            403,
          ),
      ],
    ]);

    render(<DraftDetail draftId="draft-1" />);

    fireEvent.click(await screen.findByTestId("complete-draft"));

    expect(await screen.findByTestId("draft-error")).toHaveTextContent(
      "Allow case tracking on the Consent page",
    );
    expect(push).not.toHaveBeenCalled();
  });

  it("shows and attaches suggested evidence from a previous application", async () => {
    window.sessionStorage.setItem(
      "rinavi:suggested-links:draft-1",
      JSON.stringify([{ document_id: "doc-1", group_id: "income_evidence" }]),
    );
    mockApi([
      ["/api/v1/applications/drafts/draft-1", () => jsonResponse(draftRecord())],
      [
        "/api/v1/vault/documents",
        () =>
          jsonResponse([
            {
              id: "doc-1",
              original_filename: "income.txt",
              content_type: "text/plain",
              size_bytes: 10,
              status: "processed",
              classification: "income",
              note: null,
              created_at: "2026-11-13T00:00:00",
              processed_at: "2026-11-13T00:00:00",
            },
          ]),
      ],
      [
        "/api/v1/applications/drafts/draft-1/documents/doc-1",
        () =>
          jsonResponse(draftRecord({ document_links: { income_evidence: ["doc-1"] } })),
      ],
    ]);

    render(<DraftDetail draftId="draft-1" />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Attach income.txt" }),
    );

    await waitFor(() =>
      expect(screen.queryByTestId("suggested-evidence")).not.toBeInTheDocument(),
    );
    expect(
      window.sessionStorage.getItem("rinavi:suggested-links:draft-1"),
    ).toBeNull();
  });

  describe("typed text that has not been saved yet", () => {
    const savedWithPurpose = () =>
      draftRecord({
        values: {
          applicant_name: { value: "Asha Devi", origin: "profile" },
          purpose: { value: "Rent", origin: "citizen" },
        },
      });

    function calls(): string[] {
      return vi
        .mocked(fetch)
        .mock.calls.map(([url, init]) => `${init?.method ?? "GET"} ${String(url)}`)
        .map((line) => line.replace(/^(\w+) https?:\/\/[^/]+/, "$1 "));
    }

    it("saves it before previewing, so the preview shows what is on screen", async () => {
      mockApi([
        ["/api/v1/applications/drafts/draft-1", () => jsonResponse(draftRecord())],
        ["/api/v1/vault/documents", () => jsonResponse([])],
        [
          "/api/v1/applications/drafts/draft-1/fields/purpose",
          () => jsonResponse(savedWithPurpose()),
        ],
        [
          "/api/v1/applications/drafts/draft-1/export",
          () => jsonResponse({ text: "Purpose: Rent" }),
        ],
      ]);

      render(<DraftDetail draftId="draft-1" />);
      fireEvent.change(await screen.findByLabelText("Purpose of certificate *"), {
        target: { value: "Rent" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Preview final draft" }));

      expect(await screen.findByTestId("export-text")).toHaveTextContent("Rent");
      const log = calls();
      const put = log.indexOf("PUT /api/v1/applications/drafts/draft-1/fields/purpose");
      const exported = log.findIndex((line) => line.endsWith("/draft-1/export"));
      expect(put).toBeGreaterThan(-1);
      expect(exported).toBeGreaterThan(put);
      const putCall = vi
        .mocked(fetch)
        .mock.calls.find(([, init]) => init?.method === "PUT");
      expect(putCall?.[1]?.body).toBe(JSON.stringify({ value: "Rent" }));
    });

    it("does not preview when the edit cannot be saved", async () => {
      mockApi([
        ["/api/v1/applications/drafts/draft-1", () => jsonResponse(draftRecord())],
        ["/api/v1/vault/documents", () => jsonResponse([])],
        [
          "/api/v1/applications/drafts/draft-1/fields/purpose",
          () => jsonResponse({ detail: "boom" }, 500),
        ],
        [
          "/api/v1/applications/drafts/draft-1/export",
          () => jsonResponse({ text: "stale preview" }),
        ],
      ]);

      render(<DraftDetail draftId="draft-1" />);
      const input = await screen.findByLabelText("Purpose of certificate *");
      fireEvent.change(input, { target: { value: "Rent" } });
      fireEvent.click(screen.getByRole("button", { name: "Preview final draft" }));

      expect(await screen.findByTestId("draft-error")).toHaveTextContent(
        "Could not save your change to Purpose of certificate",
      );
      expect(calls().some((line) => line.endsWith("/draft-1/export"))).toBe(false);
      expect(screen.queryByTestId("export-text")).not.toBeInTheDocument();
      expect(input).toHaveValue("Rent");
    });

    it("saves it before finishing the draft", async () => {
      mockApi([
        ["/api/v1/applications/drafts/draft-1", () => jsonResponse(draftRecord())],
        ["/api/v1/vault/documents", () => jsonResponse([])],
        [
          "/api/v1/applications/drafts/draft-1/fields/purpose",
          () => jsonResponse(savedWithPurpose()),
        ],
        [
          "/api/v1/applications/drafts/draft-1/complete",
          () => jsonResponse(caseRecord()),
        ],
      ]);

      render(<DraftDetail draftId="draft-1" />);
      fireEvent.change(await screen.findByLabelText("Purpose of certificate *"), {
        target: { value: "Rent" },
      });
      fireEvent.click(screen.getByTestId("complete-draft"));

      await waitFor(() => expect(push).toHaveBeenCalledWith("/locker/case-1"));
      const log = calls();
      const put = log.indexOf("PUT /api/v1/applications/drafts/draft-1/fields/purpose");
      const completed = log.findIndex((line) => line.endsWith("/draft-1/complete"));
      expect(put).toBeGreaterThan(-1);
      expect(completed).toBeGreaterThan(put);
    });

    it("does not finish when the edit cannot be saved", async () => {
      mockApi([
        ["/api/v1/applications/drafts/draft-1", () => jsonResponse(draftRecord())],
        ["/api/v1/vault/documents", () => jsonResponse([])],
        [
          "/api/v1/applications/drafts/draft-1/fields/purpose",
          () => jsonResponse({ detail: "boom" }, 500),
        ],
        [
          "/api/v1/applications/drafts/draft-1/complete",
          () => jsonResponse(caseRecord()),
        ],
      ]);

      render(<DraftDetail draftId="draft-1" />);
      fireEvent.change(await screen.findByLabelText("Purpose of certificate *"), {
        target: { value: "Rent" },
      });
      fireEvent.click(screen.getByTestId("complete-draft"));

      expect(await screen.findByTestId("draft-error")).toHaveTextContent(
        "Could not save your change",
      );
      expect(calls().some((line) => line.endsWith("/draft-1/complete"))).toBe(false);
      expect(push).not.toHaveBeenCalled();
      await waitFor(() => expect(screen.getByTestId("complete-draft")).toBeEnabled());
    });

    it("saves nothing extra when nothing was typed", async () => {
      mockApi([
        ["/api/v1/applications/drafts/draft-1", () => jsonResponse(draftRecord())],
        ["/api/v1/vault/documents", () => jsonResponse([])],
        [
          "/api/v1/applications/drafts/draft-1/export",
          () => jsonResponse({ text: "Preview" }),
        ],
      ]);

      render(<DraftDetail draftId="draft-1" />);
      fireEvent.click(
        await screen.findByRole("button", { name: "Preview final draft" }),
      );

      await screen.findByTestId("export-text");
      expect(calls().some((line) => line.startsWith("PUT "))).toBe(false);
    });

    it("keeps text typed into other fields when profile values are refreshed", async () => {
      mockApi([
        ["/api/v1/applications/drafts/draft-1", () => jsonResponse(draftRecord())],
        ["/api/v1/vault/documents", () => jsonResponse([])],
        [
          "/api/v1/applications/drafts/draft-1/refresh",
          () => jsonResponse(draftRecord()),
        ],
      ]);

      render(<DraftDetail draftId="draft-1" />);
      const input = await screen.findByLabelText("Purpose of certificate *");
      fireEvent.change(input, { target: { value: "Rent" } });
      fireEvent.click(screen.getByRole("button", { name: "Refresh from profile" }));

      await waitFor(() =>
        expect(calls().some((line) => line.endsWith("/refresh"))).toBe(true),
      );
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Refresh from profile" })).toBeEnabled(),
      );
      expect(screen.getByLabelText("Purpose of certificate *")).toHaveValue("Rent");
    });
  });
});
