import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ProfileValue } from "@/lib/profile";
import type { DocumentRecord } from "@/lib/vault";

import { ProfilePage } from "./ProfilePage";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const ACTIVE_GRANT = {
  id: "g1",
  purpose: "profile.storage",
  policy_version: "1.0",
  granted_at: "2026-11-12T00:00:00",
  withdrawn_at: null,
};

function value(overrides: Partial<ProfileValue> = {}): ProfileValue {
  return {
    id: "v1",
    field_key: "full_name",
    value: "Asha Devi",
    status: "unconfirmed",
    source_document_id: "d1",
    source_locator: "line 1",
    confidence: "high",
    stale_reason: null,
    correction_history: [],
    updated_at: "2026-11-12T00:00:00",
    ...overrides,
  };
}

const PROCESSED_DOCUMENT: DocumentRecord = {
  id: "d1",
  original_filename: "income.txt",
  content_type: "text/plain",
  size_bytes: 42,
  status: "processed",
  classification: "income",
  note: null,
  created_at: "2026-11-12T00:00:00",
  processed_at: "2026-11-12T00:00:01",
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

describe("ProfilePage", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("shows the consent gate when profile storage is not allowed", async () => {
    mockApi([["/api/v1/consent/grants", () => jsonResponse([])]]);

    render(<ProfilePage />);

    expect(await screen.findByTestId("profile-consent-gate")).toBeInTheDocument();
  });

  it("deletes all stored values from the consent gate", async () => {
    let method: string | undefined;
    mockApi([
      ["/api/v1/consent/grants", () => jsonResponse([])],
      [
        "/api/v1/profile/values",
        (init) => {
          method = init?.method;
          return new Response(null, { status: 204 });
        },
      ],
    ]);

    render(<ProfilePage />);

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Delete all stored profile values",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Confirm delete all" }));

    expect(await screen.findByTestId("values-deleted")).toBeInTheDocument();
    expect(method).toBe("DELETE");
  });

  it("tells the citizen drafts are not pre-filled while storage is off", async () => {
    mockApi([["/api/v1/consent/grants", () => jsonResponse([])]]);

    render(<ProfilePage />);

    const gate = await screen.findByTestId("profile-consent-gate");
    expect(gate).toHaveTextContent(
      "Your profile is stored only after you allow it",
    );
    expect(gate).toHaveTextContent(/drafts are not pre-filled/);
    expect(gate).toHaveTextContent(/kept until you delete them/);
  });

  it("shows stored values when the vault cannot be listed", async () => {
    mockApi([
      ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
      [
        "/api/v1/profile/values",
        () => jsonResponse([value({ status: "confirmed" })]),
      ],
      [
        "/api/v1/vault/documents",
        () => jsonResponse({ detail: "consent required" }, 403),
      ],
    ]);

    render(<ProfilePage />);

    expect(await screen.findByText("Asha Devi")).toBeInTheDocument();
    expect(screen.queryByTestId("profile-error")).not.toBeInTheDocument();
    // Hidden names are explained rather than silently dropped.
    expect(screen.getByTestId("documents-unavailable")).toHaveTextContent(
      /document processing is turned off/,
    );
    expect(screen.getByText(/its name is hidden/)).toBeInTheDocument();
  });

  it("confirms an unconfirmed value and says what that changes", async () => {
    mockApi([
      ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
      [
        "/api/v1/profile/values/v1/confirm",
        () => jsonResponse(value({ status: "confirmed" })),
      ],
      ["/api/v1/profile/values", () => jsonResponse([value()])],
      ["/api/v1/vault/documents", () => jsonResponse([])],
    ]);

    render(<ProfilePage />);

    fireEvent.click(await screen.findByRole("button", { name: /^Confirm:/ }));

    expect(await screen.findByTestId("profile-notice")).toHaveTextContent(
      /Full name confirmed.*pre-filled/,
    );
    expect(screen.getByTestId("profile-value")).toHaveTextContent("Confirmed");
    expect(screen.queryByText(/Needs review/)).not.toBeInTheDocument();
    // Focus stays on the row so a keyboard user does not lose their place.
    expect(screen.getByRole("button", { name: /^Correct:/ })).toHaveFocus();
  });

  it("offers Reject for a value that needs review and Remove only once it is confirmed", async () => {
    mockApi([
      ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
      [
        "/api/v1/profile/values",
        () =>
          jsonResponse([
            value(),
            value({ id: "v2", field_key: "gender", value: "female", status: "confirmed" }),
          ]),
      ],
      ["/api/v1/vault/documents", () => jsonResponse([])],
    ]);

    render(<ProfilePage />);

    const rows = await screen.findAllByTestId("profile-value");
    const review = within(rows[0]);
    expect(review.getByRole("button", { name: "Reject: Full name" })).toBeVisible();
    expect(review.queryByRole("button", { name: /^Remove/ })).toBeNull();
    const confirmed = within(rows[1]);
    expect(confirmed.getByRole("button", { name: "Remove: Gender" })).toBeVisible();
    expect(confirmed.queryByRole("button", { name: /^Reject/ })).toBeNull();
    expect(confirmed.queryByRole("button", { name: /^Confirm:/ })).toBeNull();
  });

  it("rejects a wrong value through the reject route and says it was not used", async () => {
    const calls: Array<[string, string | undefined]> = [];
    mockApi([
      ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
      [
        "/api/v1/profile/values/v1/reject",
        (init) => {
          calls.push(["reject", init?.method]);
          return new Response(null, { status: 204 });
        },
      ],
      ["/api/v1/profile/values", () => jsonResponse([value()])],
      ["/api/v1/vault/documents", () => jsonResponse([])],
    ]);

    render(<ProfilePage />);

    fireEvent.click(await screen.findByRole("button", { name: "Reject: Full name" }));

    expect(await screen.findByTestId("profile-notice")).toHaveTextContent(
      /Full name rejected and removed.*not used/,
    );
    expect(screen.queryByTestId("profile-value")).not.toBeInTheDocument();
    expect(calls).toEqual([["reject", "POST"]]);
    expect(screen.getByTestId("profile-empty")).toHaveFocus();
  });

  it("removes a confirmed value", async () => {
    let method: string | undefined;
    mockApi([
      ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
      [
        "/api/v1/profile/values/v1",
        (init) => {
          method = init?.method;
          return new Response(null, { status: 204 });
        },
      ],
      [
        "/api/v1/profile/values",
        () => jsonResponse([value({ status: "confirmed" })]),
      ],
      ["/api/v1/vault/documents", () => jsonResponse([])],
    ]);

    render(<ProfilePage />);

    fireEvent.click(await screen.findByRole("button", { name: /^Remove:/ }));

    await waitFor(() =>
      expect(screen.queryByTestId("profile-value")).not.toBeInTheDocument(),
    );
    expect(method).toBe("DELETE");
    expect(screen.getByTestId("profile-notice")).toHaveTextContent(
      "Full name removed from your profile.",
    );
  });

  it("corrects a value, trims it, and explains it becomes the citizen's own", async () => {
    let body: unknown;
    mockApi([
      ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
      [
        "/api/v1/profile/values/v1/correct",
        (init) => {
          body = JSON.parse(String(init?.body));
          return jsonResponse(
            value({
              value: "Asha Devi Sharma",
              status: "confirmed",
              source_document_id: null,
              source_locator: null,
              confidence: null,
              correction_history: [
                { old_value: "Asha Devi", corrected_at: "2026-11-12T01:00:00" },
              ],
            }),
          );
        },
      ],
      ["/api/v1/profile/values", () => jsonResponse([value()])],
      ["/api/v1/vault/documents", () => jsonResponse([])],
    ]);

    render(<ProfilePage />);

    fireEvent.click(await screen.findByRole("button", { name: /^Correct:/ }));
    const input = await screen.findByLabelText("Correct Full name");
    expect(input).toHaveFocus();
    expect(input).toHaveAccessibleDescription(/your own confirmed value/);
    fireEvent.change(input, { target: { value: "  Asha Devi Sharma  " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Asha Devi Sharma")).toBeInTheDocument();
    expect(body).toEqual({ value: "Asha Devi Sharma" });
    expect(screen.getByTestId("profile-notice")).toHaveTextContent(
      /Full name saved as your confirmed value/,
    );
    // The earlier reading is kept visible and the source link is explained.
    expect(screen.getByText(/Earlier value: Asha Devi/)).toBeInTheDocument();
    expect(screen.getByText(/no longer tied to a document/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Correct Full name")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Correct:/ })).toHaveFocus();
  });

  it("explains an empty correction and sends nothing", async () => {
    mockApi([
      ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
      ["/api/v1/profile/values", () => jsonResponse([value()])],
      ["/api/v1/vault/documents", () => jsonResponse([])],
    ]);

    render(<ProfilePage />);

    fireEvent.click(await screen.findByRole("button", { name: /^Correct:/ }));
    const input = await screen.findByLabelText("Correct Full name");
    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const alert = await screen.findByText(/Enter a value/);
    expect(alert).toHaveAttribute("role", "alert");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription(/Enter a value/);
    expect(input).toHaveFocus();
    const posted = vi
      .mocked(fetch)
      .mock.calls.some(([url]) => String(url).endsWith("/correct"));
    expect(posted).toBe(false);

    // Typing again clears the message.
    fireEvent.change(input, { target: { value: "Asha" } });
    expect(screen.queryByText(/Enter a value/)).not.toBeInTheDocument();
  });

  it("refuses a correction over 500 characters and says by how much", async () => {
    mockApi([
      ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
      ["/api/v1/profile/values", () => jsonResponse([value()])],
      ["/api/v1/vault/documents", () => jsonResponse([])],
    ]);

    render(<ProfilePage />);

    fireEvent.click(await screen.findByRole("button", { name: /^Correct:/ }));
    fireEvent.change(await screen.findByLabelText("Correct Full name"), {
      target: { value: "a".repeat(501) },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText(/500 characters or fewer.*entered 501/),
    ).toBeInTheDocument();
  });

  it("cancels a correction with the button or Escape and returns focus to the row", async () => {
    mockApi([
      ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
      ["/api/v1/profile/values", () => jsonResponse([value()])],
      ["/api/v1/vault/documents", () => jsonResponse([])],
    ]);

    render(<ProfilePage />);

    fireEvent.click(await screen.findByRole("button", { name: /^Correct:/ }));
    await screen.findByLabelText("Correct Full name");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByLabelText("Correct Full name")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Correct:/ })).toHaveFocus();

    fireEvent.click(screen.getByRole("button", { name: /^Correct:/ }));
    fireEvent.keyDown(await screen.findByLabelText("Correct Full name"), {
      key: "Escape",
    });
    expect(screen.queryByLabelText("Correct Full name")).not.toBeInTheDocument();
    expect(screen.getByText("Asha Devi")).toBeInTheDocument();
  });

  it("explains a value whose source document was deleted and what to do", async () => {
    let body: unknown;
    mockApi([
      ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
      [
        "/api/v1/profile/values/v1/correct",
        (init) => {
          body = JSON.parse(String(init?.body));
          return jsonResponse(
            value({
              status: "confirmed",
              source_document_id: null,
              source_locator: null,
              confidence: null,
            }),
          );
        },
      ],
      [
        "/api/v1/profile/values",
        () =>
          jsonResponse([
            value({
              status: "stale",
              stale_reason: "source_document_deleted",
              source_document_id: null,
              source_locator: null,
            }),
          ]),
      ],
      ["/api/v1/vault/documents", () => jsonResponse([])],
    ]);

    render(<ProfilePage />);

    expect(await screen.findByText(/Needs re-check/)).toBeInTheDocument();
    expect(
      screen.getByText(/the source document was deleted/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/source_document_deleted/)).not.toBeInTheDocument();
    const explanation = screen.getByTestId("stale-explanation");
    expect(explanation).toHaveTextContent(/document this value came from was deleted/);
    expect(explanation).toHaveTextContent(/Drafts do not use it/);
    expect(screen.getByTestId("profile-summary")).toHaveTextContent(
      "1 needs a re-check",
    );
    // A stale value cannot be confirmed (the API refuses it), so no Confirm.
    expect(screen.queryByRole("button", { name: /^Confirm:/ })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Re-check and save: Full name" }));
    const input = await screen.findByLabelText("Correct Full name");
    expect(input).toHaveValue("Asha Devi");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(body).toEqual({ value: "Asha Devi" }));
    expect(await screen.findByTestId("profile-notice")).toHaveTextContent(
      /saved as your confirmed value/,
    );
    expect(screen.queryByTestId("stale-explanation")).not.toBeInTheDocument();
  });

  it("shows gender capitalised but keeps the stored value lowercase", async () => {
    mockApi([
      ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
      [
        "/api/v1/profile/values",
        () =>
          jsonResponse([
            value({ id: "v2", field_key: "gender", value: "female" }),
          ]),
      ],
      ["/api/v1/vault/documents", () => jsonResponse([])],
    ]);

    render(<ProfilePage />);

    expect(await screen.findByText("Female")).toBeInTheDocument();
    expect(screen.queryByText("female")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Correct:/ }));

    expect(await screen.findByLabelText("Correct Gender")).toHaveValue(
      "female",
    );
  });

  it("promotes values from a processed document and explains the result", async () => {
    mockApi([
      ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
      ["/api/v1/profile/values/promote", () => jsonResponse([value()])],
      ["/api/v1/profile/values", () => jsonResponse([])],
      ["/api/v1/vault/documents", () => jsonResponse([PROCESSED_DOCUMENT])],
    ]);

    render(<ProfilePage />);

    fireEvent.click(
      await screen.findByRole("button", { name: /^Use this document/ }),
    );

    expect(await screen.findByText("Asha Devi")).toBeInTheDocument();
    expect(screen.getByTestId("profile-value")).toHaveTextContent("Needs review");
    expect(screen.getByText(/from income.txt, line 1/)).toBeInTheDocument();
    expect(screen.getByTestId("profile-notice")).toHaveTextContent(
      /Read 1 value from income.txt.*marked Needs review until you confirm or correct it/,
    );
    expect(screen.getByTestId("profile-summary")).toHaveFocus();
  });

  it("explains low confidence and names the source document", async () => {
    mockApi([
      ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
      [
        "/api/v1/profile/values",
        () => jsonResponse([value({ confidence: "low" })]),
      ],
      ["/api/v1/vault/documents", () => jsonResponse([PROCESSED_DOCUMENT])],
    ]);

    render(<ProfilePage />);

    expect(
      await screen.findByText(/low confidence, check it against the document/),
    ).toBeInTheDocument();
    expect(screen.getByText(/from income.txt, line 1/)).toBeInTheDocument();
    expect(screen.getByTestId("profile-summary")).toHaveTextContent(
      "1 needs review (1 low confidence)",
    );
  });

  it("summarises how many values need attention", async () => {
    mockApi([
      ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
      [
        "/api/v1/profile/values",
        () =>
          jsonResponse([
            value({ id: "a", field_key: "address", value: "12 Test Lane" }),
            value({ id: "b", field_key: "gender", value: "female", confidence: "low" }),
            value({ id: "c", field_key: "full_name", status: "confirmed" }),
            value({
              id: "d",
              field_key: "annual_income",
              value: "120000",
              status: "stale",
              stale_reason: "source_document_deleted",
              source_document_id: null,
            }),
          ]),
      ],
      ["/api/v1/vault/documents", () => jsonResponse([PROCESSED_DOCUMENT])],
    ]);

    render(<ProfilePage />);

    expect(await screen.findByTestId("profile-summary")).toHaveTextContent(
      "4 values in your profile: 2 need review (1 low confidence), 1 needs a re-check, 1 confirmed.",
    );
  });

  it("says which values drafts use and that RINAVI submits nothing", async () => {
    mockApi([
      ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
      ["/api/v1/profile/values", () => jsonResponse([value()])],
      ["/api/v1/vault/documents", () => jsonResponse([])],
    ]);

    render(<ProfilePage />);

    const guide = await screen.findByTestId("profile-guide");
    expect(guide).toHaveTextContent(
      /Only confirmed values pre-fill your application drafts, and only while profile storage is allowed/,
    );
    expect(guide).toHaveTextContent(/never used/);
    expect(guide).toHaveTextContent(/does not submit anything/);
    expect(guide).toHaveTextContent(/Confirm it.*Correct it.*Reject it/);
  });

  it("lists the fields that are not in the profile and links to the vault", async () => {
    mockApi([
      ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
      ["/api/v1/profile/values", () => jsonResponse([value()])],
      ["/api/v1/vault/documents", () => jsonResponse([])],
    ]);

    render(<ProfilePage />);

    const missing = await screen.findByTestId("profile-missing");
    expect(missing).toHaveTextContent(
      "Not in your profile yet: Father's name, Date of birth, Gender, Address, Annual income.",
    );
    expect(missing).not.toHaveTextContent("Full name");
    expect(within(missing).getByRole("link")).toHaveAttribute("href", "/vault");
  });

  it("guides an empty profile towards the vault", async () => {
    mockApi([
      ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
      ["/api/v1/profile/values", () => jsonResponse([])],
      ["/api/v1/vault/documents", () => jsonResponse([])],
    ]);

    render(<ProfilePage />);

    expect(await screen.findByTestId("profile-empty")).toHaveTextContent(
      /No profile values yet/,
    );
    expect(
      screen.getByRole("link", { name: /Upload a document in your vault/ }),
    ).toHaveAttribute("href", "/vault");
  });

  it("shows a load failure with Try again instead of the consent gate", async () => {
    let attempts = 0;
    mockApi([
      [
        "/api/v1/consent/grants",
        () => {
          attempts += 1;
          return attempts === 1
            ? jsonResponse({ detail: "boom" }, 500)
            : jsonResponse([ACTIVE_GRANT]);
        },
      ],
      ["/api/v1/profile/values", () => jsonResponse([value()])],
      ["/api/v1/vault/documents", () => jsonResponse([])],
    ]);

    render(<ProfilePage />);

    expect(await screen.findByTestId("profile-error")).toHaveTextContent(
      /Could not load your profile/,
    );
    expect(screen.queryByTestId("profile-consent-gate")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("Asha Devi")).toBeInTheDocument();
    expect(screen.queryByTestId("profile-error")).not.toBeInTheDocument();
  });

  it("tells a signed-out citizen to sign in rather than blaming the network", async () => {
    mockApi([
      [
        "/api/v1/consent/grants",
        () => jsonResponse({ detail: "Not authenticated" }, 401),
      ],
    ]);

    render(<ProfilePage />);

    expect(await screen.findByTestId("profile-error")).toHaveTextContent(
      /session has ended. Sign in again/,
    );
  });

  describe("error recovery", () => {
    it("refreshes the list when a value was already changed elsewhere", async () => {
      let listed = 0;
      mockApi([
        ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
        [
          "/api/v1/profile/values/v1/confirm",
          () => jsonResponse({ detail: "Only unconfirmed values can be confirmed" }, 409),
        ],
        [
          "/api/v1/profile/values",
          () => {
            listed += 1;
            return jsonResponse(
              listed === 1 ? [value()] : [value({ status: "confirmed" })],
            );
          },
        ],
        ["/api/v1/vault/documents", () => jsonResponse([])],
      ]);

      render(<ProfilePage />);

      fireEvent.click(await screen.findByRole("button", { name: /^Confirm:/ }));

      expect(await screen.findByTestId("profile-error")).toHaveTextContent(
        /Could not confirm Full name\. It changed since you opened this page\. The list has been refreshed\./,
      );
      expect(screen.getByTestId("profile-error")).toHaveAttribute("role", "alert");
      await waitFor(() =>
        expect(screen.getByTestId("profile-value")).toHaveTextContent("Confirmed"),
      );
    });

    it("returns to the consent gate when profile storage was withdrawn", async () => {
      mockApi([
        ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
        [
          "/api/v1/profile/values/v1/correct",
          () =>
            jsonResponse({ detail: "Active consent required for profile.storage" }, 403),
        ],
        ["/api/v1/profile/values", () => jsonResponse([value()])],
        ["/api/v1/vault/documents", () => jsonResponse([])],
      ]);

      render(<ProfilePage />);

      fireEvent.click(await screen.findByRole("button", { name: /^Correct:/ }));
      fireEvent.change(await screen.findByLabelText("Correct Full name"), {
        target: { value: "Asha" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));

      expect(await screen.findByTestId("profile-consent-gate")).toBeInTheDocument();
      expect(screen.getByTestId("profile-error")).toHaveTextContent(
        /Could not save the correction to Full name\. Profile storage is turned off, so nothing was changed/,
      );
    });

    it("keeps the typed text when saving fails so it can be retried", async () => {
      mockApi([
        ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
        [
          "/api/v1/profile/values/v1/correct",
          () => jsonResponse({ detail: "oops" }, 500),
        ],
        ["/api/v1/profile/values", () => jsonResponse([value()])],
        ["/api/v1/vault/documents", () => jsonResponse([])],
      ]);

      render(<ProfilePage />);

      fireEvent.click(await screen.findByRole("button", { name: /^Correct:/ }));
      const input = await screen.findByLabelText("Correct Full name");
      fireEvent.change(input, { target: { value: "Asha Sharma" } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));

      expect(await screen.findByTestId("profile-error")).toHaveTextContent(
        /on our side/,
      );
      expect(screen.getByLabelText("Correct Full name")).toHaveValue("Asha Sharma");
      expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    });

    it("says document processing is off when Use this document is refused for it", async () => {
      mockApi([
        ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
        [
          "/api/v1/profile/values/promote",
          () =>
            jsonResponse(
              { detail: "Active consent required for documents.processing" },
              403,
            ),
        ],
        ["/api/v1/profile/values", () => jsonResponse([])],
        ["/api/v1/vault/documents", () => jsonResponse([PROCESSED_DOCUMENT])],
      ]);

      render(<ProfilePage />);

      fireEvent.click(
        await screen.findByRole("button", { name: /^Use this document/ }),
      );

      const alert = await screen.findByTestId("profile-error");
      expect(alert).toHaveTextContent(/^Could not add values from that document\./);
      expect(alert).toHaveTextContent(/Document processing is turned off.*Consent page/);
      // Profile storage is still allowed, so the page stays on the profile.
      expect(screen.queryByTestId("profile-consent-gate")).not.toBeInTheDocument();
    });

    it("says when the network is down", async () => {
      mockApi([
        ["/api/v1/consent/grants", () => jsonResponse([ACTIVE_GRANT])],
        ["/api/v1/profile/values", () => jsonResponse([value()])],
        ["/api/v1/vault/documents", () => jsonResponse([])],
      ]);

      render(<ProfilePage />);
      const reject = await screen.findByRole("button", { name: "Reject: Full name" });
      vi.mocked(fetch).mockRejectedValue(new TypeError("Failed to fetch"));
      fireEvent.click(reject);

      expect(await screen.findByTestId("profile-error")).toHaveTextContent(
        /Could not reject Full name\. Could not reach RINAVI/,
      );
      expect(screen.getByTestId("profile-value")).toBeInTheDocument();
    });
  });
});
