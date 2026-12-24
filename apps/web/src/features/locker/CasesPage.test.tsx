import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CasesPage } from "./CasesPage";
import { caseSummary } from "./caseFixtures";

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

describe("CasesPage", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("shows the consent gate when tracking is not allowed", async () => {
    mockApi([["/api/v1/consent/grants", () => jsonResponse([])]]);

    render(<CasesPage />);

    expect(await screen.findByTestId("consent-gate")).toBeInTheDocument();
  });

  it("deletes all stored cases from the consent gate", async () => {
    let method: string | undefined;
    mockApi([
      ["/api/v1/consent/grants", () => jsonResponse([])],
      [
        "/api/v1/locker/cases",
        (init) => {
          method = init?.method;
          return new Response(null, { status: 204 });
        },
      ],
    ]);

    render(<CasesPage />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Delete all stored cases" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Confirm delete all" }));

    expect(await screen.findByTestId("cases-deleted")).toBeInTheDocument();
    expect(method).toBe("DELETE");
  });

  it("grants consent and shows an empty locker", async () => {
    mockApi([
      [
        "/api/v1/consent/grants",
        (init) =>
          init?.method === "POST"
            ? jsonResponse(ACTIVE_GRANT, 201)
            : jsonResponse([]),
      ],
      ["/api/v1/locker/cases", () => jsonResponse([])],
    ]);

    render(<CasesPage />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Allow application tracking" }),
    );

    expect(await screen.findByTestId("locker-empty")).toBeInTheDocument();
  });

  it("lists cases with status chip, date, and reference number", async () => {
    mockApi([
      ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
      [
        "/api/v1/locker/cases",
        () =>
          jsonResponse([
            caseSummary({
              id: "case-2",
              service_name: "Income Certificate (Delhi)",
              status: "submitted",
              reference_number: "REF-42",
            }),
          ]),
      ],
    ]);

    render(<CasesPage />);

    expect(
      await screen.findByRole("link", { name: "Income Certificate (Delhi)" }),
    ).toHaveAttribute("href", "/locker/case-2");
    expect(screen.getByText("Submitted")).toBeInTheDocument();
    expect(screen.getByText(/REF-42/)).toBeInTheDocument();
  });

  it("says once above the list that statuses are recorded by the citizen", async () => {
    mockApi([
      ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
      [
        "/api/v1/locker/cases",
        () =>
          jsonResponse([
            caseSummary({ id: "case-3", status: "acknowledged" }),
          ]),
      ],
    ]);

    render(<CasesPage />);

    const note = await screen.findByTestId("status-recorded-note");
    expect(note).toHaveTextContent("You record each status yourself");
    expect(note).toHaveTextContent("RINAVI cannot see the portal");
  });

  it("does not show the recorded-status note on an empty locker", async () => {
    mockApi([
      ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
      ["/api/v1/locker/cases", () => jsonResponse([])],
    ]);

    render(<CasesPage />);

    await screen.findByTestId("locker-empty");
    expect(screen.queryByTestId("status-recorded-note")).not.toBeInTheDocument();
  });

  it("does not call a failed case list an empty locker, and retries it", async () => {
    let listCalls = 0;
    mockApi([
      ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
      [
        "/api/v1/locker/cases",
        () => {
          listCalls += 1;
          return listCalls === 1
            ? jsonResponse({ detail: "boom" }, 500)
            : jsonResponse([caseSummary({ id: "case-3" })]);
        },
      ],
    ]);

    render(<CasesPage />);

    expect(await screen.findByTestId("locker-load-error")).toHaveTextContent(
      "Could not load your cases.",
    );
    expect(screen.queryByTestId("locker-empty")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByTestId("case-row")).toBeInTheDocument();
    expect(screen.queryByTestId("locker-load-error")).not.toBeInTheDocument();
  });

  it("does not blame consent when the list fails after it was recorded", async () => {
    mockApi([
      [
        "/api/v1/consent/grants",
        (init) =>
          init?.method === "POST"
            ? jsonResponse(ACTIVE_GRANT, 201)
            : jsonResponse([]),
      ],
      [
        "/api/v1/locker/cases",
        () => jsonResponse({ detail: "boom" }, 500),
      ],
    ]);

    render(<CasesPage />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Allow application tracking" }),
    );

    expect(await screen.findByTestId("locker-load-error")).toBeInTheDocument();
    expect(screen.queryByText("Could not record consent.")).not.toBeInTheDocument();
    expect(screen.queryByTestId("locker-empty")).not.toBeInTheDocument();
  });
});
