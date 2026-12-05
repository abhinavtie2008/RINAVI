import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PilotInvite } from "./PilotInvite";

const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));

const API = "http://localhost:8000";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("PilotInvite", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
    replace.mockClear();
    window.history.replaceState(null, "", "/invite");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("exchanges the fragment token and clears it before navigating", async () => {
    window.location.hash = "#token=one-time-token";
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse({ id: "u1", email: "pilot+p07@rinavi.test" })
    );

    render(<PilotInvite />);

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/consent"));
    expect(fetch).toHaveBeenCalledWith(
      `${API}/api/v1/auth/pilot-invite/consume`,
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ token: "one-time-token" }),
      })
    );
    expect(window.location.hash).toBe("");
  });

  it("does not call the API when the link has no token", async () => {
    render(<PilotInvite />);

    expect(await screen.findByTestId("invite-missing")).toHaveTextContent(
      "incomplete"
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it("explains an expired or used invite", async () => {
    window.location.hash = "#token=spent";
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse({ detail: "Invite is invalid or has expired" }, 401)
    );

    render(<PilotInvite />);

    expect(await screen.findByTestId("invite-error")).toHaveTextContent(
      "invalid or has expired"
    );
  });

  it("does not echo a server error for an unexpected failure", async () => {
    window.location.hash = "#token=oops";
    vi.mocked(fetch).mockResolvedValue(jsonResponse({ detail: "boom" }, 500));

    render(<PilotInvite />);

    expect(await screen.findByTestId("invite-error")).toHaveTextContent(
      "Could not reach sign-in"
    );
  });

  it("does not call a rate-limited invite expired", async () => {
    window.location.hash = "#token=busy";
    vi.mocked(fetch).mockResolvedValue(
      jsonResponse({ detail: "Rate limit exceeded" }, 429)
    );

    render(<PilotInvite />);

    expect(await screen.findByTestId("invite-error")).toHaveTextContent(
      "Too many sign-in attempts"
    );
  });
});
