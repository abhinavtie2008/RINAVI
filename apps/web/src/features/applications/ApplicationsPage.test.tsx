import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApplicationsPage } from "./ApplicationsPage";
import { draftRecord } from "./draftFixtures";

const ACTIVE_GRANT = {
  id: "g1",
  purpose: "applications.preparation",
  policy_version: "1.0",
  granted_at: "2026-11-12T00:00:00",
  withdrawn_at: null,
};

const SERVICE = {
  slug: "delhi-income-certificate",
  name: "Income Certificate (Delhi)",
  geography: "Delhi",
  department: "Revenue Department, Government of NCT of Delhi",
  latest_version: "1.0.0",
  summary: "Prepare a Delhi income certificate application.",
  fee: "No application fee listed by the official source",
  processing_time:
    "Indicative only: around 14 days after submission; not a guarantee",
};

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

describe("ApplicationsPage", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("shows the consent gate when application preparation is not allowed", async () => {
    mockApi([["/api/v1/consent/grants", () => jsonResponse([])]]);

    render(<ApplicationsPage />);

    expect(await screen.findByTestId("consent-gate")).toBeInTheDocument();
  });

  it("grants consent and shows an empty application list", async () => {
    mockApi([
      [
        "/api/v1/consent/grants",
        (init) =>
          init?.method === "POST"
            ? jsonResponse(ACTIVE_GRANT, 201)
            : jsonResponse([]),
      ],
      ["/api/v1/applications/drafts", () => jsonResponse([])],
      ["/api/v1/catalog/services", () => jsonResponse([])],
    ]);

    render(<ApplicationsPage />);

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Allow application preparation",
      }),
    );

    expect(await screen.findByTestId("applications-empty")).toBeInTheDocument();
  });

  it("starts a new application from the service picker", async () => {
    mockApi([
      ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
      [
        "/api/v1/applications/drafts",
        (init) =>
          init?.method === "POST"
            ? jsonResponse(draftRecord(), 201)
            : jsonResponse([]),
      ],
      ["/api/v1/catalog/services", () => jsonResponse([SERVICE])],
    ]);

    render(<ApplicationsPage />);

    fireEvent.change(await screen.findByLabelText("Service"), {
      target: { value: "delhi-income-certificate" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Start new application" }),
    );

    expect(await screen.findByTestId("draft-row")).toHaveTextContent(
      "Income Certificate (Delhi)",
    );
  });

  it("deletes all saved drafts only after confirmation", async () => {
    let deleteCalls = 0;
    mockApi([
      [
        "/api/v1/consent/grants",
        () => jsonResponse([{ ...ACTIVE_GRANT, withdrawn_at: "2026-11-19T00:00:00" }]),
      ],
      [
        "/api/v1/applications/drafts",
        (init) => {
          if (init?.method === "DELETE") {
            deleteCalls += 1;
            return new Response(null, { status: 204 });
          }
          return jsonResponse([]);
        },
      ],
    ]);

    render(<ApplicationsPage />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Delete all saved drafts" }),
    );

    expect(screen.getByTestId("delete-drafts-confirm")).toHaveTextContent(
      "This deletes every saved application draft.",
    );
    expect(deleteCalls).toBe(0);

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByTestId("delete-drafts-confirm")).not.toBeInTheDocument();
    expect(deleteCalls).toBe(0);

    fireEvent.click(
      screen.getByRole("button", { name: "Delete all saved drafts" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Confirm delete all" }));

    expect(await screen.findByTestId("drafts-deleted")).toBeInTheDocument();
    expect(deleteCalls).toBe(1);
  });

  it("does not call a failed drafts request an empty list, and retries it", async () => {
    let draftCalls = 0;
    mockApi([
      ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
      [
        "/api/v1/applications/drafts",
        () => {
          draftCalls += 1;
          return draftCalls === 1
            ? jsonResponse({ detail: "boom" }, 500)
            : jsonResponse([draftRecord()]);
        },
      ],
      ["/api/v1/catalog/services", () => jsonResponse([SERVICE])],
    ]);

    render(<ApplicationsPage />);

    expect(await screen.findByTestId("drafts-load-error")).toHaveTextContent(
      "Could not load your drafts.",
    );
    expect(screen.queryByTestId("applications-empty")).not.toBeInTheDocument();
    expect(screen.queryByTestId("services-load-error")).not.toBeInTheDocument();
    // The catalog loaded, so the picker still works.
    expect(
      screen.getByRole("option", { name: "Income Certificate (Delhi)" }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByTestId("draft-row")).toBeInTheDocument();
    expect(screen.queryByTestId("drafts-load-error")).not.toBeInTheDocument();
  });

  it("shows the drafts that loaded when only the service list fails", async () => {
    mockApi([
      ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
      ["/api/v1/applications/drafts", () => jsonResponse([draftRecord()])],
      [
        "/api/v1/catalog/services",
        () => jsonResponse({ detail: "boom" }, 500),
      ],
    ]);

    render(<ApplicationsPage />);

    expect(await screen.findByTestId("services-load-error")).toHaveTextContent(
      "Could not load the list of services.",
    );
    expect(screen.getByTestId("draft-row")).toBeInTheDocument();
    expect(screen.queryByTestId("drafts-load-error")).not.toBeInTheDocument();
    expect(screen.queryByTestId("applications-empty")).not.toBeInTheDocument();
  });

  it("does not blame consent when the lists fail after it was recorded", async () => {
    mockApi([
      [
        "/api/v1/consent/grants",
        (init) =>
          init?.method === "POST"
            ? jsonResponse(ACTIVE_GRANT, 201)
            : jsonResponse([]),
      ],
      [
        "/api/v1/applications/drafts",
        () => jsonResponse({ detail: "boom" }, 500),
      ],
      ["/api/v1/catalog/services", () => jsonResponse([SERVICE])],
    ]);

    render(<ApplicationsPage />);

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Allow application preparation",
      }),
    );

    expect(await screen.findByTestId("drafts-load-error")).toBeInTheDocument();
    expect(screen.queryByText("Could not record consent.")).not.toBeInTheDocument();
  });

  describe("draft progress", () => {
    const issue = (code: string, extra: Record<string, string> = {}) => ({
      code,
      field_id: null,
      group_id: null,
      document_id: null,
      message: "API message.",
      ...extra,
    });

    function listWith(drafts: ReturnType<typeof draftRecord>[]) {
      mockApi([
        ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
        ["/api/v1/applications/drafts", () => jsonResponse(drafts)],
        ["/api/v1/catalog/services", () => jsonResponse([SERVICE])],
      ]);
    }

    it("shows how far a draft is and what to do next", async () => {
      listWith([
        draftRecord({
          validation: [
            issue("field_required", { field_id: "purpose" }),
            issue("checklist_requirement_unmet", { group_id: "income_evidence" }),
            issue("declaration_missing"),
          ],
        }),
      ]);

      render(<ApplicationsPage />);

      const row = await screen.findByTestId("draft-row");
      expect(screen.getByTestId("draft-status")).toHaveTextContent(
        "In progress: 1 of 4 parts done",
      );
      expect(row).toHaveTextContent(
        "Details 1 of 2 · Evidence 0 of 1 · Declaration not confirmed",
      );
      expect(screen.getByTestId("draft-next")).toHaveTextContent(
        "Next: Purpose of certificate is required.",
      );
      const bar = screen.getByRole("progressbar", {
        name: /In progress: 1 of 4 parts done/,
      });
      expect(bar).toHaveAttribute("value", "1");
      expect(bar).toHaveAttribute("max", "4");
      expect(row).toHaveTextContent("Pack 1.0.0 · Last saved 2026-11-12");
      // One link per row: the draft's own.
      expect(
        screen.getAllByRole("link", { name: "Income Certificate (Delhi)" }),
      ).toHaveLength(1);
      expect(
        screen.getByRole("link", { name: "Income Certificate (Delhi)" }),
      ).toHaveAccessibleDescription(
        /In progress: 1 of 4 parts done/,
      );
    });

    it("says a complete draft is ready to finish and has nothing next", async () => {
      listWith([draftRecord({ declaration_confirmed: true })]);

      render(<ApplicationsPage />);

      expect(await screen.findByTestId("draft-status")).toHaveTextContent(
        "Ready to finish",
      );
      expect(screen.queryByTestId("draft-next")).not.toBeInTheDocument();
    });

    it("says a draft with nothing entered has not been started", async () => {
      listWith([
        draftRecord({
          values: {},
          validation: [
            issue("field_required", { field_id: "applicant_name" }),
            issue("field_required", { field_id: "purpose" }),
            issue("checklist_requirement_unmet", { group_id: "income_evidence" }),
            issue("declaration_missing"),
          ],
        }),
      ]);

      render(<ApplicationsPage />);

      expect(await screen.findByTestId("draft-status")).toHaveTextContent(
        "Not started",
      );
      expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
      expect(screen.getByTestId("draft-next")).toHaveTextContent(
        "Next: Applicant name is required.",
      );
    });
  });
});
