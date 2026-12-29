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
 *
 * The fragment is read on mount and again on every `hashchange`: a facilitator
 * who pastes a fresh link into the tab that is already open changes only the
 * fragment, and the page does not remount. A token is sent at most once, which
 * also covers React StrictMode running the effect twice in development (the
 * token is single-use, so a replay would burn it). Only the newest request may
 * navigate or report an error, so a slow answer for an older link cannot
 * overwrite the result of a newer one.
 */
export function PilotInvite() {
  const router = useRouter();
  const mounted = useRef(false);
  const sentTokens = useRef(new Set<string>());
  const newest = useRef(0);
  const [state, setState] = useState<State>("reading");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    mounted.current = true;

    function consume(initial: boolean) {
      const raw = window.location.hash.startsWith("#")
        ? window.location.hash.slice(1)
        : window.location.hash;
      const token = new URLSearchParams(raw).get("token");
      if (raw !== "") {
        window.history.replaceState(
          null,
          "",
          `${window.location.pathname}${window.location.search}`,
        );
      }
      if (!token) {
        // StrictMode's second run sees the fragment the first run already
        // removed, and a cleared fragment later is not a new link: only a
        // first look at an empty or token-less link reports it as incomplete.
        // The state update is deferred out of the effect body; the lint rule
        // treats a synchronous update here as a cascading render.
        if (initial && sentTokens.current.size === 0 && newest.current === 0) {
          queueMicrotask(() => {
            if (mounted.current) setState("missing");
          });
        }
        return;
      }
      if (sentTokens.current.has(token)) return;
      sentTokens.current.add(token);
      newest.current += 1;
      const ticket = newest.current;
      queueMicrotask(() => {
        if (mounted.current && ticket === newest.current) {
          setError(null);
          setState("reading");
        }
      });

      void apiFetch("/api/v1/auth/pilot-invite/consume", {
        method: "POST",
        body: JSON.stringify({ token }),
      })
        .then(() => {
          if (mounted.current && ticket === newest.current) {
            router.replace("/consent");
          }
        })
        .catch((reason: unknown) => {
          if (!mounted.current || ticket !== newest.current) return;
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
    }

    function onHashChange() {
      consume(false);
    }

    consume(true);
    window.addEventListener("hashchange", onHashChange);
    return () => {
      mounted.current = false;
      window.removeEventListener("hashchange", onHashChange);
    };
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
