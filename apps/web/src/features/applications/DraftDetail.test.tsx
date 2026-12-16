import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { caseRecord } from "@/features/locker/caseFixtures";

import type { ProfileValue } from "@/lib/profile";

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

    fireEvent.click(await screen.findByRole("button", { name: /^Remove/ }));

    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /^Remove/ })).not.toBeInTheDocument(),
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

  describe("review and completion", () => {
    const ISSUE = (
      code: string,
      overrides: Record<string, string | null> = {},
    ) => ({
      code,
      field_id: null,
      group_id: null,
      document_id: null,
      message: "API message.",
      ...overrides,
    });

    const GRANT = (purpose: string) => ({
      id: `g-${purpose}`,
      purpose,
      policy_version: "1.0",
      granted_at: "2026-11-12T00:00:00",
      withdrawn_at: null,
    });

    const PROFILE = (
      overrides: Partial<ProfileValue> = {},
    ): ProfileValue => ({
      id: "p1",
      field_key: "full_name",
      value: "Asha Devi",
      status: "confirmed",
      source_document_id: null,
      source_locator: null,
      confidence: null,
      stale_reason: null,
      correction_history: [],
      updated_at: "2026-11-12T00:00:00",
      ...overrides,
    });

    function calls(): string[] {
      return vi
        .mocked(fetch)
        .mock.calls.map(([url, init]) => `${init?.method ?? "GET"} ${String(url)}`)
        .map((line) => line.replace(/^(\w+) https?:\/\/[^/]+/, "$1 "));
    }

    const DRAFT_URL = "/api/v1/applications/drafts/draft-1";
    const NO_DOCS: [string, () => Response] = [
      "/api/v1/vault/documents",
      () => jsonResponse([]),
    ];

    it("says where each value came from", async () => {
      mockApi([
        [
          DRAFT_URL,
          () =>
            jsonResponse(
              draftRecord({
                values: {
                  applicant_name: { value: "Asha Devi", origin: "profile" },
                  purpose: { value: "Rent", origin: "citizen" },
                },
              }),
            ),
        ],
        NO_DOCS,
      ]);

      render(<DraftDetail draftId="draft-1" />);

      await screen.findByLabelText("Applicant name *");
      expect(screen.getByLabelText("Applicant name *")).toHaveAccessibleDescription(
        /From your profile/,
      );
      expect(
        screen.getByLabelText("Purpose of certificate *"),
      ).toHaveAccessibleDescription(/Entered by you/);
    });

    it("says a required field is not filled in yet and marks it required", async () => {
      mockApi([[DRAFT_URL, () => jsonResponse(draftRecord())], NO_DOCS]);

      render(<DraftDetail draftId="draft-1" />);

      const purpose = await screen.findByLabelText("Purpose of certificate *");
      expect(purpose).toBeRequired();
      expect(purpose).toHaveAccessibleDescription(/Not filled in yet/);
    });

    it("tells the citizen the date and number formats before they type", async () => {
      const draft = draftRecord();
      draft.template_snapshot.fields.push(
        { id: "dob", label: "Date of birth", binding: null, required: true, format: "date" },
        { id: "income", label: "Annual income (INR)", binding: null, required: true, format: "numeric" },
      );
      mockApi([[DRAFT_URL, () => jsonResponse(draft)], NO_DOCS]);

      render(<DraftDetail draftId="draft-1" />);

      expect(await screen.findByLabelText("Date of birth *")).toHaveAccessibleDescription(
        /YYYY-MM-DD, for example 1994-03-12/,
      );
      expect(screen.getByLabelText("Annual income (INR) *")).toHaveAccessibleDescription(
        /Digits only/,
      );
    });

    it("ties a field's error to the field and says what to type", async () => {
      const draft = draftRecord({
        validation: [
          ISSUE("field_format_invalid", { field_id: "purpose" }),
        ],
      });
      draft.template_snapshot.fields[1].format = "date";
      mockApi([[DRAFT_URL, () => jsonResponse(draft)], NO_DOCS]);

      render(<DraftDetail draftId="draft-1" />);

      const input = await screen.findByLabelText("Purpose of certificate *");
      expect(input).toBeInvalid();
      expect(input).toHaveAccessibleDescription(
        /not in the expected form\. Use the form YYYY-MM-DD/,
      );
    });

    it("counts what is done and what is left", async () => {
      mockApi([
        [
          DRAFT_URL,
          () =>
            jsonResponse(
              draftRecord({
                validation: [
                  ISSUE("field_required", { field_id: "purpose" }),
                  ISSUE("checklist_requirement_unmet", {
                    group_id: "income_evidence",
                  }),
                  ISSUE("declaration_missing"),
                ],
              }),
            ),
        ],
        NO_DOCS,
      ]);

      render(<DraftDetail draftId="draft-1" />);

      const progress = await screen.findByTestId("draft-progress");
      expect(progress).toHaveTextContent("Details: 1 of 2 required fields complete");
      expect(progress).toHaveTextContent("Evidence: 0 of 1 required groups have a document");
      expect(progress).toHaveTextContent("Declaration: not confirmed yet");
      expect(progress).toHaveTextContent("Everything you save is kept in this draft");
    });

    it("lists every open problem and moves focus to it", async () => {
      mockApi([
        [
          DRAFT_URL,
          () =>
            jsonResponse(
              draftRecord({
                validation: [
                  ISSUE("field_required", { field_id: "purpose" }),
                  ISSUE("checklist_requirement_unmet", {
                    group_id: "income_evidence",
                  }),
                  ISSUE("declaration_missing"),
                ],
              }),
            ),
        ],
        NO_DOCS,
      ]);

      render(<DraftDetail draftId="draft-1" />);

      const list = await screen.findByTestId("draft-issues");
      expect(list).toHaveTextContent("To do before you can finish (3)");
      fireEvent.click(within(list).getByRole("link", { name: "Purpose of certificate is required." }));
      expect(screen.getByLabelText("Purpose of certificate *")).toHaveFocus();

      fireEvent.click(within(list).getByRole("link", { name: "Income evidence needs a document." }));
      expect(document.getElementById("group-income_evidence")).toHaveFocus();

      fireEvent.click(within(list).getByRole("link", { name: "The declaration is not confirmed." }));
      expect(screen.getByRole("checkbox")).toHaveFocus();
    });

    it("saves a field with Enter and says so", async () => {
      mockApi([
        [DRAFT_URL, () => jsonResponse(draftRecord())],
        NO_DOCS,
        [
          `${DRAFT_URL}/fields/purpose`,
          () =>
            jsonResponse(
              draftRecord({
                values: {
                  applicant_name: { value: "Asha Devi", origin: "profile" },
                  purpose: { value: "Rent", origin: "citizen" },
                },
              }),
            ),
        ],
      ]);

      render(<DraftDetail draftId="draft-1" />);

      const input = await screen.findByLabelText("Purpose of certificate *");
      fireEvent.change(input, { target: { value: "Rent" } });
      expect(screen.getByTestId("unsaved-note")).toHaveTextContent(
        "1 field has changes that are not saved yet",
      );
      expect(input).toHaveAccessibleDescription(/not saved yet/);
      fireEvent.submit(input.closest("form") as HTMLFormElement);

      expect(await screen.findByTestId("draft-notice")).toHaveTextContent(
        "Purpose of certificate saved.",
      );
      expect(screen.queryByTestId("unsaved-note")).not.toBeInTheDocument();
    });

    it("says a saved value still needs fixing", async () => {
      mockApi([
        [DRAFT_URL, () => jsonResponse(draftRecord())],
        NO_DOCS,
        [
          `${DRAFT_URL}/fields/purpose`,
          () =>
            jsonResponse(
              draftRecord({
                values: {
                  applicant_name: { value: "Asha Devi", origin: "profile" },
                  purpose: { value: "x", origin: "citizen" },
                },
                validation: [ISSUE("field_format_invalid", { field_id: "purpose" })],
              }),
            ),
        ],
      ]);

      render(<DraftDetail draftId="draft-1" />);
      fireEvent.change(await screen.findByLabelText("Purpose of certificate *"), {
        target: { value: "x" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Save Purpose of certificate" }));

      expect(await screen.findByTestId("draft-notice")).toHaveTextContent(
        /saved, but it still needs fixing/,
      );
    });

    it("keeps typed text and names the cause when a save fails", async () => {
      mockApi([
        [DRAFT_URL, () => jsonResponse(draftRecord())],
        NO_DOCS,
        [`${DRAFT_URL}/fields/purpose`, () => jsonResponse({ detail: "boom" }, 500)],
      ]);

      render(<DraftDetail draftId="draft-1" />);
      const input = await screen.findByLabelText("Purpose of certificate *");
      fireEvent.change(input, { target: { value: "Rent" } });
      fireEvent.click(screen.getByRole("button", { name: "Save Purpose of certificate" }));

      const alert = await screen.findByTestId("draft-error");
      expect(alert).toHaveTextContent(/Could not save Purpose of certificate\. Something went wrong on our side/);
      expect(alert).toHaveAttribute("role", "alert");
      expect(input).toHaveValue("Rent");
      expect(screen.getByTestId("unsaved-note")).toBeInTheDocument();
    });

    it("saves every unsaved field at once and warns before the tab closes", async () => {
      const addEvent = vi.spyOn(window, "addEventListener");
      mockApi([
        [DRAFT_URL, () => jsonResponse(draftRecord())],
        NO_DOCS,
        [
          `${DRAFT_URL}/fields/purpose`,
          () =>
            jsonResponse(
              draftRecord({
                values: {
                  applicant_name: { value: "Asha Devi", origin: "profile" },
                  purpose: { value: "Rent", origin: "citizen" },
                },
              }),
            ),
        ],
      ]);

      render(<DraftDetail draftId="draft-1" />);
      fireEvent.change(await screen.findByLabelText("Purpose of certificate *"), {
        target: { value: "Rent" },
      });
      expect(addEvent.mock.calls.some(([type]) => type === "beforeunload")).toBe(true);
      fireEvent.click(screen.getByRole("button", { name: "Save all changes" }));

      expect(await screen.findByTestId("draft-notice")).toHaveTextContent("Saved 1 change.");
      addEvent.mockRestore();
    });

    describe("profile pre-fill and consent", () => {
      it("explains that nothing is pre-filled while profile storage is off", async () => {
        const draft = draftRecord({ values: {} });
        mockApi([
          [DRAFT_URL, () => jsonResponse(draft)],
          NO_DOCS,
          ["/api/v1/consent/grants", () => jsonResponse([GRANT("applications.preparation")])],
        ]);

        render(<DraftDetail draftId="draft-1" />);

        const status = await screen.findByTestId("prefill-status");
        expect(status).toHaveTextContent(/Profile storage is off/);
        expect(status).toHaveTextContent(/Refresh from profile changes nothing/);
        expect(within(status).getByRole("link", { name: "Consent page" })).toHaveAttribute(
          "href",
          "/consent",
        );
        expect(screen.getByLabelText("Applicant name *")).toHaveAccessibleDescription(
          /Profile storage is off, so this was not filled in from your profile/,
        );
        expect(
          vi.mocked(fetch).mock.calls.some(([url]) => String(url).endsWith("/profile/values")),
        ).toBe(false);
      });

      it("lets the citizen clear a profile value that can no longer be checked", async () => {
        const draft = draftRecord({
          validation: [ISSUE("value_diverges_from_profile", { field_id: "applicant_name" })],
        });
        mockApi([
          [DRAFT_URL, () => jsonResponse(draft)],
          NO_DOCS,
          ["/api/v1/consent/grants", () => jsonResponse([])],
          [
            `${DRAFT_URL}/fields/applicant_name`,
            () => jsonResponse(draftRecord({ values: {} })),
          ],
        ]);

        render(<DraftDetail draftId="draft-1" />);

        fireEvent.click(
          await screen.findByRole("button", {
            name: "Clear and enter it myself: Applicant name",
          }),
        );

        expect(await screen.findByTestId("draft-notice")).toHaveTextContent(
          "Applicant name cleared. Enter it yourself below.",
        );
        const put = vi
          .mocked(fetch)
          .mock.calls.find(([, init]) => init?.method === "PUT");
        expect(put?.[1]?.body).toBe(JSON.stringify({ value: "" }));
        expect(screen.getByLabelText("Applicant name *")).toBeEnabled();
        expect(screen.getByLabelText("Applicant name *")).toHaveFocus();
      });

      it("offers the confirmed profile value when the citizen typed something different", async () => {
        const draft = draftRecord({
          values: { applicant_name: { value: "Asha D", origin: "citizen" } },
          validation: [ISSUE("value_not_source_linked", { field_id: "applicant_name" })],
        });
        let refreshed = false;
        mockApi([
          [DRAFT_URL, () => jsonResponse(draft)],
          NO_DOCS,
          ["/api/v1/consent/grants", () => jsonResponse([GRANT("profile.storage")])],
          ["/api/v1/profile/values", () => jsonResponse([PROFILE()])],
          [
            `${DRAFT_URL}/fields/applicant_name`,
            () => jsonResponse(draftRecord({ values: {} })),
          ],
          [
            `${DRAFT_URL}/refresh`,
            () => {
              refreshed = true;
              return jsonResponse(draftRecord());
            },
          ],
        ]);

        render(<DraftDetail draftId="draft-1" />);

        expect(await screen.findByText(/Your confirmed profile says "Asha Devi"/)).toBeInTheDocument();
        fireEvent.click(
          screen.getByRole("button", { name: "Use profile value: Applicant name" }),
        );

        expect(await screen.findByTestId("draft-notice")).toHaveTextContent(
          "Applicant name now uses your confirmed profile value.",
        );
        expect(refreshed).toBe(true);
        expect(screen.getByLabelText("Applicant name *")).toBeDisabled();
      });

      describe("advisories from official pages", () => {
        const ADVISORY = {
          code: "name_differs_from_profile",
          field_id: "applicant_name",
          message:
            'This name differs from your confirmed profile name ("Asha Devi"). Check it.',
          source_title: "Revenue Department, GNCTD — Income Certificate",
          source_url: "https://revenue.delhi.gov.in/revenue/income-certificate",
          checked_on: "2026-12-16",
        };

        it("shows an advisory with its source and does not offer it as something to fix", async () => {
          const draft = draftRecord({
            values: {
              applicant_name: {
                value: "Asha D",
                origin: "citizen",
                overrides_profile: true,
              },
            },
            advisories: [ADVISORY],
          });
          mockApi([
            [DRAFT_URL, () => jsonResponse(draft)],
            NO_DOCS,
            ["/api/v1/consent/grants", () => jsonResponse([])],
          ]);

          render(<DraftDetail draftId="draft-1" />);

          const summary = await screen.findByTestId("draft-advisories");
          expect(summary).toHaveTextContent("Worth a second look (1)");
          expect(summary).toHaveTextContent(/do not stop you from finishing/);
          expect(
            within(summary).getByRole("link", {
              name: "Applicant name differs from your confirmed profile name.",
            }),
          ).toBeInTheDocument();
          const note = screen.getByTestId("field-advisory");
          expect(note).toHaveTextContent("Worth checking:");
          expect(
            within(note).getByRole("link", { name: /Income Certificate/ }),
          ).toHaveAttribute(
            "href",
            "https://revenue.delhi.gov.in/revenue/income-certificate",
          );
          expect(screen.getByLabelText("Applicant name *")).toHaveAccessibleDescription(
            /Worth checking/,
          );
          // Not an error: the to-do list and the finish button are unaffected.
          expect(screen.queryByTestId("draft-issues")).not.toBeInTheDocument();
          expect(screen.getByTestId("draft-ready")).toBeInTheDocument();
        });

        it("shows nothing when there are no advisories", async () => {
          mockApi([
            [DRAFT_URL, () => jsonResponse(draftRecord())],
            NO_DOCS,
            ["/api/v1/consent/grants", () => jsonResponse([])],
          ]);

          render(<DraftDetail draftId="draft-1" />);
          await screen.findByLabelText("Applicant name *");

          expect(screen.queryByTestId("draft-advisories")).not.toBeInTheDocument();
          expect(screen.queryByTestId("field-advisory")).not.toBeInTheDocument();
        });

        it("explains a date of birth in the future next to the field", async () => {
          const draft = draftRecord({
            validation: [
              ISSUE("date_in_future", {
                field_id: "applicant_name",
                message: "This date of birth is in the future. Check the year.",
              }),
            ],
          });
          mockApi([
            [DRAFT_URL, () => jsonResponse(draft)],
            NO_DOCS,
            ["/api/v1/consent/grants", () => jsonResponse([])],
          ]);

          render(<DraftDetail draftId="draft-1" />);

          expect(
            await screen.findByRole("link", { name: "Applicant name is in the future." }),
          ).toBeInTheDocument();
          expect(screen.getByText("This date of birth is in the future. Check the year.")).toBeInTheDocument();
        });
      });

      describe("using their own value instead of the profile's", () => {
        const OWN = (value = "Asha D") =>
          draftRecord({
            values: {
              applicant_name: {
                value,
                origin: "citizen",
                overrides_profile: true,
              },
            },
          });

        function mockProfileDraft(
          onPut: (init?: RequestInit) => Response,
          draft = draftRecord(),
        ) {
          mockApi([
            [DRAFT_URL, () => jsonResponse(draft)],
            NO_DOCS,
            ["/api/v1/consent/grants", () => jsonResponse([GRANT("profile.storage")])],
            ["/api/v1/profile/values", () => jsonResponse([PROFILE()])],
            [`${DRAFT_URL}/fields/applicant_name`, onPut],
            [`${DRAFT_URL}/refresh`, () => jsonResponse(draftRecord())],
          ]);
        }

        function putBodies(): unknown[] {
          return vi
            .mocked(fetch)
            .mock.calls.filter(([, init]) => init?.method === "PUT")
            .map(([, init]) => JSON.parse(String(init?.body)));
        }

        it("unlocks the field on request and saves the value with the override flag", async () => {
          mockProfileDraft(() => jsonResponse(OWN()));

          render(<DraftDetail draftId="draft-1" />);

          expect(await screen.findByLabelText("Applicant name *")).toBeDisabled();
          fireEvent.click(
            await screen.findByRole("button", {
              name: "Use my own value instead: Applicant name",
            }),
          );

          const input = screen.getByLabelText("Applicant name *");
          expect(input).toBeEnabled();
          expect(input).toHaveValue("Asha Devi");
          expect(input).toHaveFocus();
          expect(screen.getByText(/Entering your own value instead of your profile/)).toBeInTheDocument();
          // Nothing is sent until the citizen saves.
          expect(putBodies()).toEqual([]);

          fireEvent.change(input, { target: { value: "Asha D" } });
          fireEvent.click(screen.getByRole("button", { name: "Save Applicant name" }));

          expect(await screen.findByTestId("draft-notice")).toHaveTextContent(
            "Applicant name saved with your own value instead of your profile's.",
          );
          expect(putBodies()).toEqual([{ value: "Asha D", override_profile: true }]);
          expect(screen.getByText("Entered by you, instead of your profile")).toBeInTheDocument();
          expect(
            screen.getByText(/You chose to keep your own value. Your confirmed profile says "Asha Devi"/),
          ).toBeInTheDocument();
          expect(
            screen.queryByRole("button", { name: "Use my own value instead: Applicant name" }),
          ).not.toBeInTheDocument();
        });

        it("cancels without changing the draft", async () => {
          mockProfileDraft(() => jsonResponse(OWN()));

          render(<DraftDetail draftId="draft-1" />);
          fireEvent.click(
            await screen.findByRole("button", {
              name: "Use my own value instead: Applicant name",
            }),
          );
          fireEvent.change(screen.getByLabelText("Applicant name *"), {
            target: { value: "Something else" },
          });
          expect(screen.getByTestId("unsaved-note")).toBeInTheDocument();

          fireEvent.click(screen.getByRole("button", { name: "Cancel: Applicant name" }));

          expect(screen.getByLabelText("Applicant name *")).toBeDisabled();
          expect(screen.getByLabelText("Applicant name *")).toHaveValue("Asha Devi");
          expect(screen.queryByTestId("unsaved-note")).not.toBeInTheDocument();
          expect(putBodies()).toEqual([]);
        });

        it("does not save a value that is the same as the profile's", async () => {
          mockProfileDraft(() => jsonResponse(OWN()));

          render(<DraftDetail draftId="draft-1" />);
          fireEvent.click(
            await screen.findByRole("button", {
              name: "Use my own value instead: Applicant name",
            }),
          );
          fireEvent.change(screen.getByLabelText("Applicant name *"), {
            target: { value: " Asha Devi " },
          });
          fireEvent.click(screen.getByRole("button", { name: "Save Applicant name" }));

          expect(await screen.findByTestId("draft-error")).toHaveTextContent(
            /same as your profile value for Applicant name/,
          );
          expect(putBodies()).toEqual([]);
        });

        it("saves an unlocked field with the flag from Save all changes", async () => {
          mockApi([
            [DRAFT_URL, () => jsonResponse(draftRecord())],
            NO_DOCS,
            ["/api/v1/consent/grants", () => jsonResponse([GRANT("profile.storage")])],
            ["/api/v1/profile/values", () => jsonResponse([PROFILE()])],
            [`${DRAFT_URL}/fields/applicant_name`, () => jsonResponse(OWN())],
          ]);

          render(<DraftDetail draftId="draft-1" />);
          fireEvent.click(
            await screen.findByRole("button", {
              name: "Use my own value instead: Applicant name",
            }),
          );
          fireEvent.change(screen.getByLabelText("Applicant name *"), {
            target: { value: "Asha D" },
          });
          fireEvent.click(screen.getByRole("button", { name: "Save all changes" }));

          await screen.findByTestId("draft-notice");
          expect(putBodies()).toEqual([{ value: "Asha D", override_profile: true }]);
        });

        it("keeps a typed override when the profile is refreshed", async () => {
          mockProfileDraft(() => jsonResponse(OWN()));

          render(<DraftDetail draftId="draft-1" />);
          fireEvent.click(
            await screen.findByRole("button", {
              name: "Use my own value instead: Applicant name",
            }),
          );
          fireEvent.change(screen.getByLabelText("Applicant name *"), {
            target: { value: "Asha D" },
          });
          fireEvent.click(screen.getAllByRole("button", { name: "Refresh from profile" })[0]);

          await screen.findByTestId("draft-notice");
          expect(screen.getByLabelText("Applicant name *")).toHaveValue("Asha D");
          expect(screen.getByLabelText("Applicant name *")).toBeEnabled();
        });

        it("offers to keep the citizen's value when it differs from the profile", async () => {
          const conflicted = draftRecord({
            values: { applicant_name: { value: "Asha D", origin: "citizen" } },
            validation: [ISSUE("value_not_source_linked", { field_id: "applicant_name" })],
          });
          mockProfileDraft(() => jsonResponse(OWN()), conflicted);

          render(<DraftDetail draftId="draft-1" />);
          fireEvent.click(
            await screen.findByRole("button", { name: "Keep my value: Applicant name" }),
          );

          expect(await screen.findByTestId("draft-notice")).toHaveTextContent(
            "Applicant name saved with your own value instead of your profile's.",
          );
          expect(putBodies()).toEqual([{ value: "Asha D", override_profile: true }]);
        });

        it("lets the citizen go back to the profile value after keeping their own", async () => {
          mockProfileDraft(() => jsonResponse(draftRecord({ values: {} })), OWN());

          render(<DraftDetail draftId="draft-1" />);
          fireEvent.click(
            await screen.findByRole("button", { name: "Use profile value: Applicant name" }),
          );

          expect(await screen.findByTestId("draft-notice")).toHaveTextContent(
            "Applicant name now uses your confirmed profile value.",
          );
          expect(putBodies()).toEqual([{ value: "" }]);
          expect(screen.getByLabelText("Applicant name *")).toBeDisabled();
        });

        it("does not offer it while profile storage is off", async () => {
          mockApi([
            [DRAFT_URL, () => jsonResponse(draftRecord())],
            NO_DOCS,
            ["/api/v1/consent/grants", () => jsonResponse([])],
          ]);

          render(<DraftDetail draftId="draft-1" />);
          await screen.findByTestId("prefill-status");

          expect(
            screen.queryByRole("button", { name: /Use my own value instead/ }),
          ).not.toBeInTheDocument();
        });

        it("names the override in the final review", async () => {
          mockProfileDraft(() => jsonResponse(OWN()), OWN());

          render(<DraftDetail draftId="draft-1" />);
          await screen.findByLabelText("Applicant name *");

          expect(
            screen.getByText(/entered by you, instead of your profile\)/),
          ).toBeInTheDocument();
        });
      });

      it("explains why a profile value was not used when it still needs review", async () => {
        mockApi([
          [DRAFT_URL, () => jsonResponse(draftRecord({ values: {} }))],
          NO_DOCS,
          ["/api/v1/consent/grants", () => jsonResponse([GRANT("profile.storage")])],
          [
            "/api/v1/profile/values",
            () => jsonResponse([PROFILE({ status: "unconfirmed" })]),
          ],
        ]);

        render(<DraftDetail draftId="draft-1" />);

        expect(await screen.findByLabelText("Applicant name *")).toBeEnabled();
        expect(screen.getByLabelText("Applicant name *")).toHaveAccessibleDescription(
          /still needs review, so it was not used/,
        );
        expect(screen.getByTestId("prefill-status")).toHaveTextContent(
          "Only values you have confirmed",
        );
      });

      it("says how many fields a refresh updated", async () => {
        mockApi([
          [DRAFT_URL, () => jsonResponse(draftRecord({ values: {} }))],
          NO_DOCS,
          ["/api/v1/consent/grants", () => jsonResponse([GRANT("profile.storage")])],
          ["/api/v1/profile/values", () => jsonResponse([PROFILE()])],
          [`${DRAFT_URL}/refresh`, () => jsonResponse(draftRecord())],
        ]);

        render(<DraftDetail draftId="draft-1" />);
        await screen.findByTestId("prefill-status");
        fireEvent.click(screen.getByRole("button", { name: "Refresh from profile" }));

        expect(await screen.findByTestId("draft-notice")).toHaveTextContent(
          "Refreshed from your profile. 1 field updated.",
        );
      });
    });

    describe("final review", () => {
      it("shows every value with its source, the evidence and the declaration", async () => {
        const draft = draftRecord({
          values: {
            applicant_name: { value: "Asha Devi", origin: "profile" },
            purpose: { value: "Rent", origin: "citizen" },
          },
          document_links: { income_evidence: ["doc-1"] },
          declaration_confirmed: true,
        });
        mockApi([
          [DRAFT_URL, () => jsonResponse(draft)],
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
        ]);

        render(<DraftDetail draftId="draft-1" />);

        const review = await screen.findByTestId("final-review");
        await waitFor(() => expect(review).toHaveTextContent("income.txt"));
        expect(review).toHaveTextContent("Asha Devi (from your profile)");
        expect(review).toHaveTextContent("Rent (entered by you)");
        expect(review).toHaveTextContent("Confirmed");
        expect(review).toHaveTextContent(/does not submit this application/);
        expect(within(review).getByTestId("complete-draft")).toBeInTheDocument();
      });

      it("marks what is missing and does not offer Finish", async () => {
        mockApi([
          [
            DRAFT_URL,
            () =>
              jsonResponse(
                draftRecord({
                  values: {},
                  validation: [
                    ISSUE("field_required", { field_id: "applicant_name" }),
                    ISSUE("field_required", { field_id: "purpose" }),
                  ],
                }),
              ),
          ],
          NO_DOCS,
        ]);

        render(<DraftDetail draftId="draft-1" />);

        const review = await screen.findByTestId("final-review");
        expect(review).toHaveTextContent("Missing (required)");
        expect(review).toHaveTextContent("No document attached (required)");
        expect(screen.getByTestId("draft-not-ready")).toHaveTextContent(
          "Not ready to finish: 2 things need fixing",
        );
        expect(screen.queryByTestId("complete-draft")).not.toBeInTheDocument();
      });

      it("does not ask the server for a preview while problems remain", async () => {
        mockApi([
          [
            DRAFT_URL,
            () =>
              jsonResponse(
                draftRecord({
                  validation: [ISSUE("field_required", { field_id: "purpose" })],
                }),
              ),
          ],
          NO_DOCS,
        ]);

        render(<DraftDetail draftId="draft-1" />);
        fireEvent.click(await screen.findByRole("button", { name: "Preview final draft" }));

        expect(await screen.findByTestId("draft-error")).toHaveTextContent(
          "1 thing needs fixing before this draft can be previewed or finished",
        );
        expect(calls().some((line) => line.endsWith("/export"))).toBe(false);
        expect(screen.getByTestId("draft-feedback")).toHaveFocus();
      });

      it("explains a 409 from the server when the draft changed under it", async () => {
        mockApi([
          [DRAFT_URL, () => jsonResponse(draftRecord())],
          NO_DOCS,
          [`${DRAFT_URL}/export`, () => jsonResponse({ detail: "Draft has unresolved issues" }, 409)],
        ]);

        render(<DraftDetail draftId="draft-1" />);
        fireEvent.click(await screen.findByRole("button", { name: "Preview final draft" }));

        expect(await screen.findByTestId("draft-error")).toHaveTextContent(
          /Some required information is missing or needs fixing/,
        );
      });
    });
  });
});
