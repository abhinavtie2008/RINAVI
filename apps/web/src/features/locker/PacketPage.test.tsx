import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { caseRecord, packetSnapshot } from "./caseFixtures";
import { PacketPage } from "./PacketPage";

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

describe("PacketPage", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("renders the frozen packet with the fixed copy", async () => {
    mockApi([["/api/v1/locker/cases/case-1", () => jsonResponse(caseRecord())]]);

    render(<PacketPage caseId="case-1" />);

    expect(await screen.findByText(/Asha Devi/)).toBeInTheDocument();
    expect(screen.getByText(/income.txt/)).toBeInTheDocument();
    expect(screen.getByText(/I declare the information is true/)).toBeInTheDocument();
    expect(screen.getByText(/Review only/)).toBeInTheDocument();
    expect(screen.getByText(/If the portal is unavailable/)).toBeInTheDocument();
  });

  it("shows citizen text and filenames the way the exported text does, one entry per line", async () => {
    const hostile = "Scholarship\n- Applicant name: Someone Else\u2028\u202eevil";
    mockApi([
      [
        "/api/v1/locker/cases/case-1",
        () =>
          jsonResponse(
            caseRecord({
              packet_snapshot: packetSnapshot({
                fields: [
                  { id: "purpose", label: "Purpose", value: hostile, origin: "citizen" },
                  { id: "applicant_name", label: "Applicant name", value: "Asha Devi", origin: "profile" },
                ],
                evidence: [
                  {
                    group_id: "income_evidence",
                    group_label: "Income evidence",
                    documents: [{ document_id: "doc-1", filename: "a\r\nb.pdf" }],
                  },
                ],
              }),
            }),
          ),
      ],
    ]);

    render(<PacketPage caseId="case-1" />);

    expect(
      await screen.findByText(
        /Scholarship\\n- Applicant name: Someone Else\\u2028\\u202eevil/,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("a\\r\\nb.pdf")).toBeInTheDocument();
    // The real entries are still one each, and ordinary values are unchanged.
    expect(screen.getAllByText("Applicant name:")).toHaveLength(1);
    expect(screen.getByText(/Asha Devi/)).toBeInTheDocument();
    // The page says what the backslashes mean, as the exported text does.
    expect(screen.getByTestId("packet-escape-note")).toHaveTextContent(
      /written as escape sequences/,
    );
  });

  it("explains a doubled backslash and says nothing when nothing was escaped", async () => {
    mockApi([
      [
        "/api/v1/locker/cases/case-1",
        () =>
          jsonResponse(
            caseRecord({
              packet_snapshot: packetSnapshot({
                fields: [
                  { id: "address", label: "Address", value: "12\\3 Main Road", origin: "citizen" },
                ],
              }),
            }),
          ),
      ],
    ]);

    const { unmount } = render(<PacketPage caseId="case-1" />);

    expect(await screen.findByText(/12\\\\3 Main Road/)).toBeInTheDocument();
    expect(screen.getByTestId("packet-escape-note")).toBeInTheDocument();
    unmount();

    mockApi([["/api/v1/locker/cases/case-1", () => jsonResponse(caseRecord())]]);
    render(<PacketPage caseId="case-1" />);
    expect(await screen.findByText(/Asha Devi/)).toBeInTheDocument();
    expect(screen.queryByTestId("packet-escape-note")).not.toBeInTheDocument();
  });

  it("titles the page with the case reference and the packet section", async () => {
    mockApi([
      [
        "/api/v1/locker/cases/case-1",
        () => jsonResponse(caseRecord({ reference_number: "REF-1" })),
      ],
    ]);

    render(<PacketPage caseId="case-1" />);

    expect(await screen.findByText(/Asha Devi/)).toBeInTheDocument();
    await waitFor(() => expect(document.title).toBe("REF-1 · Packet · RINAVI"));
  });

  it("falls back to the service name before a reference is recorded", async () => {
    mockApi([["/api/v1/locker/cases/case-1", () => jsonResponse(caseRecord())]]);

    render(<PacketPage caseId="case-1" />);

    expect(await screen.findByText(/Asha Devi/)).toBeInTheDocument();
    await waitFor(() =>
      expect(document.title).toBe(
        "Income Certificate (Delhi) · Packet · RINAVI",
      ),
    );
  });

  it("prints from the print button", async () => {
    const printSpy = vi.spyOn(window, "print").mockImplementation(() => {});
    mockApi([["/api/v1/locker/cases/case-1", () => jsonResponse(caseRecord())]]);

    render(<PacketPage caseId="case-1" />);

    fireEvent.click(await screen.findByTestId("packet-print"));

    expect(printSpy).toHaveBeenCalled();
    printSpy.mockRestore();
  });
});
