import { render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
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

  function postedTokens(): string[] {
    return vi
      .mocked(fetch)
      .mock.calls.map(([, init]) => (JSON.parse(String(init?.body)) as { token: string }).token);
  }

  it("removes the fragment before the request is sent", async () => {
    window.location.hash = "#token=one-time-token";
    let hashWhenSent: string | null = null;
    vi.mocked(fetch).mockImplementation(async () => {
      hashWhenSent = window.location.hash;
      return jsonResponse({});
    });

    render(<PilotInvite />);

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/consent"));
    expect(hashWhenSent).toBe("");
  });

  it("sends the token once under StrictMode", async () => {
    window.location.hash = "#token=one-time-token";
    vi.mocked(fetch).mockImplementation(async () => jsonResponse({}));

    render(
      <StrictMode>
        <PilotInvite />
      </StrictMode>
    );

    await waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
    expect(postedTokens()).toEqual(["one-time-token"]);
    expect(screen.queryByTestId("invite-missing")).not.toBeInTheDocument();
  });

  it("exchanges a link pasted into the tab after the page is already open", async () => {
    window.location.hash = "#token=first";
    vi.mocked(fetch).mockImplementation(async () => jsonResponse({}));

    render(<PilotInvite />);
    await waitFor(() => expect(replace).toHaveBeenCalledTimes(1));

    window.location.hash = "#token=second";

    await waitFor(() => expect(postedTokens()).toEqual(["first", "second"]));
    await waitFor(() => expect(replace).toHaveBeenCalledTimes(2));
    expect(window.location.hash).toBe("");
  });

  it("does not send the same token twice", async () => {
    window.location.hash = "#token=same";
    vi.mocked(fetch).mockImplementation(async () => jsonResponse({}));

    render(<PilotInvite />);
    await waitFor(() => expect(replace).toHaveBeenCalledTimes(1));

    window.location.hash = "#token=same";
    await new Promise((resolve) => setTimeout(resolve, 30));

    expect(postedTokens()).toEqual(["same"]);
  });

  it("ignores the answer to an older link once a newer one was sent", async () => {
    window.location.hash = "#token=slow";
    let releaseSlow: (response: Response) => void = () => {};
    vi.mocked(fetch).mockImplementation(async (_url, init) => {
      const { token } = JSON.parse(String(init?.body)) as { token: string };
      if (token === "slow") {
        return new Promise<Response>((resolve) => {
          releaseSlow = resolve;
        });
      }
      return jsonResponse({});
    });

    render(<PilotInvite />);
    await waitFor(() => expect(postedTokens()).toEqual(["slow"]));

    window.location.hash = "#token=fast";
    await waitFor(() => expect(replace).toHaveBeenCalledTimes(1));

    releaseSlow(jsonResponse({ detail: "Invite is invalid or has expired" }, 401));
    await new Promise((resolve) => setTimeout(resolve, 30));

    expect(screen.queryByTestId("invite-error")).not.toBeInTheDocument();
    expect(replace).toHaveBeenCalledTimes(1);
  });
});
