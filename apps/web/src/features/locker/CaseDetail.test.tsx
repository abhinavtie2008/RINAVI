import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { draftRecord } from "@/features/applications/draftFixtures";

import { CaseDetail } from "./CaseDetail";
import { caseEvent, caseRecord } from "./caseFixtures";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const ACTIVE_GRANT = {
  id: "g1",
  purpose: "locker.tracking",
  policy_version: "1.0",
  granted_at: "2026-11-13T00:00:00",
  withdrawn_at: null,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// The page reads the consent grants before it loads a case; unless a test lists
// its own grants handler, the citizen has already allowed tracking.
function mockApi(
  handlers: Array<[suffix: string, handler: (init?: RequestInit) => Response]>,
) {
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const url = String(input);
    const match = handlers.find(([suffix]) => url.endsWith(suffix));
    if (!match) {
      if (url.endsWith("/api/v1/consent/grants")) {
        return jsonResponse([ACTIVE_GRANT]);
      }
      return jsonResponse({}, 404);
    }
    return match[1](init);
  });
}

describe("CaseDetail", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
    window.sessionStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("asks for tracking consent before loading a case", async () => {
    mockApi([
      [
        "/api/v1/consent/grants",
        (init) =>
          init?.method === "POST"
            ? jsonResponse(ACTIVE_GRANT, 201)
            : jsonResponse([]),
      ],
      ["/api/v1/locker/cases/case-1", () => jsonResponse(caseRecord())],
    ]);

    render(<CaseDetail caseId="case-1" />);

    expect(await screen.findByTestId("consent-gate")).toBeInTheDocument();
    expect(screen.queryByTestId("case-status-chip")).not.toBeInTheDocument();

    // The gate must stop the request, not only hide the chip: a regression that
    // preloads the case and renders it after the grant would pass the two
    // assertions above.
    const caseCalls = () =>
      vi
        .mocked(fetch)
        .mock.calls.filter(([input]) =>
          String(input).endsWith("/api/v1/locker/cases/case-1"),
        );
    expect(caseCalls()).toHaveLength(0);

    fireEvent.click(
      screen.getByRole("button", { name: "Allow application tracking" }),
    );

    expect(await screen.findByTestId("case-status-chip")).toBeInTheDocument();
    await waitFor(() => expect(caseCalls()).toHaveLength(1));
  });

  it("deletes a case only after confirmation and returns to the locker", async () => {
    let method: string | undefined;
    mockApi([
      [
        "/api/v1/locker/cases/case-1",
        (init) => {
          if (init?.method === "DELETE") {
            method = init.method;
            return new Response(null, { status: 204 });
          }
          return jsonResponse(caseRecord());
        },
      ],
    ]);

    render(<CaseDetail caseId="case-1" />);

    fireEvent.click(await screen.findByTestId("start-delete"));
    expect(await screen.findByTestId("delete-confirmation")).toBeInTheDocument();
    expect(method).toBeUndefined();

    fireEvent.click(screen.getByTestId("confirm-delete"));

    await waitFor(() => expect(push).toHaveBeenCalledWith("/locker"));
    expect(method).toBe("DELETE");
  });

  it("renders the status chip, numbers, and journal newest first", async () => {
    const record = caseRecord({
      status: "acknowledged",
      reference_number: "REF-1",
      acknowledgement_number: "ACK-9",
      events: [
        caseEvent({ id: "e1", type: "created" }),
        caseEvent({
          id: "e2",
          type: "submitted",
          payload: { reference_number: "REF-1" },
        }),
        caseEvent({
          id: "e3",
          type: "acknowledged",
          payload: { acknowledgement_number: "ACK-9" },
        }),
      ],
    });
    mockApi([["/api/v1/locker/cases/case-1", () => jsonResponse(record)]]);

    render(<CaseDetail caseId="case-1" />);

    expect(await screen.findByTestId("case-status-chip")).toHaveTextContent(
      "Acknowledged",
    );
    expect(
      screen.getByText(
        (_content, element) =>
          element?.tagName === "P" &&
          element.textContent === "Reference number: REF-1",
      ),
    ).toBeInTheDocument();
    const events = screen.getAllByTestId("case-event");
    expect(events[0]).toHaveTextContent("Acknowledgement recorded");
    expect(events[2]).toHaveTextContent("Application prepared");
  });

  // Phase 1C: a green "Acknowledged" chip reads as portal confirmation. The
  // status is only what the citizen recorded, so the page says that beside the
  // chip, for every status, not only in the consent gate.
  it.each(["prepared", "submitted", "acknowledged", "outcome_received"] as const)(
    "says next to the %s status that the citizen recorded it and RINAVI cannot see the portal",
    async (status) => {
      mockApi([
        [
          "/api/v1/locker/cases/case-1",
          () => jsonResponse(caseRecord({ status })),
        ],
      ]);

      render(<CaseDetail caseId="case-1" />);

      const note = await screen.findByTestId("status-recorded-note");
      expect(note).toHaveTextContent("You record each status yourself");
      expect(note).toHaveTextContent("RINAVI cannot see the portal");
      expect(note).toHaveTextContent("does not update it");
    },
  );

  it("titles the page with the case reference", async () => {
    mockApi([
      [
        "/api/v1/locker/cases/case-1",
        () => jsonResponse(caseRecord({ reference_number: "REF-1" })),
      ],
    ]);

    render(<CaseDetail caseId="case-1" />);

    await screen.findByTestId("case-status-chip");
    // The title is set in an effect after the record lands, so read it with the
    // same retry the element assertions get rather than once, immediately.
    await waitFor(() => expect(document.title).toBe("REF-1 · Case · RINAVI"));
  });

  it("shows acknowledgement guidance for a submitted case without one", async () => {
    mockApi([
      [
        "/api/v1/locker/cases/case-1",
        () =>
          jsonResponse(
            caseRecord({ status: "submitted", reference_number: "REF-1" }),
          ),
      ],
    ]);

    render(<CaseDetail caseId="case-1" />);

    expect(
      await screen.findByTestId("acknowledgement-note"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("portal-down-guidance")).toBeInTheDocument();
  });

  it("records a submission and refreshes the case", async () => {
    mockApi([
      [
        "/api/v1/locker/cases/case-1/events",
        () =>
          jsonResponse(
            caseRecord({ status: "submitted", reference_number: "REF-7" }),
          ),
      ],
      ["/api/v1/locker/cases/case-1", () => jsonResponse(caseRecord())],
    ]);

    render(<CaseDetail caseId="case-1" />);

    fireEvent.change(
      await screen.findByLabelText("Reference number (optional)"),
      { target: { value: "REF-7" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Mark as submitted" }));

    expect(await screen.findByText("Submitted")).toBeInTheDocument();
  });

  it("records an uncertain submission with the right event payload", async () => {
    const bodies: unknown[] = [];
    mockApi([
      [
        "/api/v1/locker/cases/case-1/events",
        (init) => {
          bodies.push(JSON.parse(String(init?.body)));
          return jsonResponse(caseRecord({ status: "uncertain" }));
        },
      ],
      ["/api/v1/locker/cases/case-1", () => jsonResponse(caseRecord())],
    ]);

    render(<CaseDetail caseId="case-1" />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Mark as uncertain" }),
    );

    expect(await screen.findByText("Uncertain")).toBeInTheDocument();
    expect(bodies).toEqual([{ type: "uncertain" }]);
  });

  it("applies again, stores suggestions, and opens the new draft", async () => {
    mockApi([
      [
        "/api/v1/locker/cases/case-1/apply-again",
        () =>
          jsonResponse(
            {
              draft: draftRecord(),
              suggested_links: [
                { document_id: "doc-1", group_id: "income_evidence" },
              ],
            },
            201,
          ),
      ],
      ["/api/v1/locker/cases/case-1", () => jsonResponse(caseRecord())],
    ]);

    render(<CaseDetail caseId="case-1" />);

    fireEvent.click(await screen.findByTestId("apply-again"));

    await waitFor(() =>
      expect(push).toHaveBeenCalledWith("/applications/draft-1"),
    );
    expect(
      window.sessionStorage.getItem("rinavi:suggested-links:draft-1"),
    ).toBe(JSON.stringify([{ document_id: "doc-1", group_id: "income_evidence" }]));
  });

  it("still opens the new draft when session storage is blocked", async () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    try {
      mockApi([
        [
          "/api/v1/locker/cases/case-1/apply-again",
          () =>
            jsonResponse(
              {
                draft: draftRecord(),
                suggested_links: [
                  { document_id: "doc-1", group_id: "income_evidence" },
                ],
              },
              201,
            ),
        ],
        ["/api/v1/locker/cases/case-1", () => jsonResponse(caseRecord())],
      ]);

      render(<CaseDetail caseId="case-1" />);

      fireEvent.click(await screen.findByTestId("apply-again"));

      await waitFor(() =>
        expect(push).toHaveBeenCalledWith("/applications/draft-1"),
      );
      expect(screen.queryByTestId("case-error")).not.toBeInTheDocument();
    } finally {
      setItem.mockRestore();
    }
  });
});
