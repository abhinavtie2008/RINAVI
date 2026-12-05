"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { LoadingMessage, StatusMessage } from "@/components/StatusMessage";
import { apiFetch, ApiError } from "@/lib/api";

type State = "reading" | "missing" | "error";

/**
 * Exchanges the invite token for a session.
 *
 * The token is read from the URL fragment, which the browser never sends to
 * the server. It is removed from the address bar and history before the
 * request, so a reload cannot replay it and a screenshot of the page does not
 * carry a live credential.
 */
export function PilotInvite() {
  const router = useRouter();
  const started = useRef(false);
  const [state, setState] = useState<State>("reading");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // React StrictMode runs effects twice in development. The token is
    // single-use, so the second run must not burn it with a replay.
    if (started.current) return;
    started.current = true;

    const raw = window.location.hash.startsWith("#")
      ? window.location.hash.slice(1)
      : window.location.hash;
    const token = new URLSearchParams(raw).get("token");
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${window.location.search}`,
    );
    if (!token) {
      // Defer the state update out of the effect body; the lint rule treats a
      // synchronous update here as a cascading render.
      queueMicrotask(() => setState("missing"));
      return;
    }

    void apiFetch("/api/v1/auth/pilot-invite/consume", {
      method: "POST",
      body: JSON.stringify({ token }),
    })
      .then(() => {
        router.replace("/consent");
      })
      .catch((reason: unknown) => {
        const status = reason instanceof ApiError ? reason.status : null;
        if (status === 401) {
          setError(
            "This invite is invalid or has expired. Ask the facilitator for a new one.",
          );
        } else if (status === 429) {
          setError("Too many sign-in attempts. Wait a minute, then try again.");
        } else if (status === 404) {
          setError(
            "Pilot sign-in is not available on this deployment. Ask the facilitator.",
          );
        } else {
          setError(
            "Could not reach sign-in. Check the connection, then ask the facilitator to re-issue the invite.",
          );
        }
        setState("error");
      });
  }, [router]);

  if (state === "missing") {
    return (
      <StatusMessage testId="invite-missing">
        This invite link is incomplete. Ask the facilitator for a new link.
      </StatusMessage>
    );
  }
  if (state === "error") {
    return <StatusMessage testId="invite-error">{error}</StatusMessage>;
  }
  return <LoadingMessage testId="invite-loading" />;
}
