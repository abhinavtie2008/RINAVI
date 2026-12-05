"use client";

import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { useEffect, useState, type FormEvent } from "react";

import { LoadingMessage, StatusMessage } from "@/components/StatusMessage";
import { apiFetch } from "@/lib/api";

type Me = {
  id: string;
  email: string;
  display_name: string;
  created_at: string;
};

type PasskeyBegin = {
  challenge_id: string;
  options: unknown;
};

type Mode = {
  dev_signin_enabled: boolean;
  pilot_invites_enabled: boolean;
  passkeys_enabled: boolean;
};

// If /auth/mode cannot be read, show no sign-in control. The backend still
// refuses every closed path; this keeps the page from advertising one.
const CLOSED_MODE: Mode = {
  dev_signin_enabled: false,
  pilot_invites_enabled: false,
  passkeys_enabled: false,
};

export function SignInArea() {
  const [me, setMe] = useState<Me | null>(null);
  const [mode, setMode] = useState<Mode | null>(null);
  const [checked, setChecked] = useState(false);
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([
      apiFetch<Me>("/api/v1/auth/me").catch(() => null),
      apiFetch<Mode>("/api/v1/auth/mode").catch(() => CLOSED_MODE),
    ]).then(([user, authMode]) => {
      if (!active) return;
      setMe(user);
      setMode(authMode);
      setChecked(true);
    });
    return () => {
      active = false;
    };
  }, []);

  async function handleDevSignin(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const user = await apiFetch<Me>("/api/v1/auth/dev-signin", {
        method: "POST",
        body: JSON.stringify({ email }),
      });
      setMe(user);
    } catch {
      setError("Sign-in failed. Is the backend running?");
    } finally {
      setBusy(false);
    }
  }

  async function handlePasskeyLogin() {
    setBusy(true);
    setError(null);
    try {
      const begin = await apiFetch<PasskeyBegin>("/api/v1/auth/passkey/login/begin", {
        method: "POST",
      });
      const assertion = await startAuthentication(begin.options as never);
      const user = await apiFetch<Me>("/api/v1/auth/passkey/login/finish", {
        method: "POST",
        body: JSON.stringify({
          challenge_id: begin.challenge_id,
          credential: JSON.stringify(assertion),
        }),
      });
      setMe(user);
    } catch {
      setError("Passkey sign-in failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAddPasskey() {
    setBusy(true);
    setError(null);
    try {
      const begin = await apiFetch<PasskeyBegin>("/api/v1/auth/passkey/register/begin", {
        method: "POST",
      });
      const attestation = await startRegistration(begin.options as never);
      await apiFetch("/api/v1/auth/passkey/register/finish", {
        method: "POST",
        body: JSON.stringify({
          challenge_id: begin.challenge_id,
          credential: JSON.stringify(attestation),
        }),
      });
    } catch {
      setError("Passkey registration failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSignOut() {
    setBusy(true);
    setError(null);
    try {
      await apiFetch<void>("/api/v1/auth/logout", { method: "POST" });
      setMe(null);
    } catch {
      // The session is still live, so stay signed in and say why nothing happened.
      setError("Sign-out failed. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const canUsePasskey = mode?.passkeys_enabled === true;

  if (!checked) {
    return <LoadingMessage testId="auth-loading" />;
  }

  if (me) {
    return (
      <div
        data-testid="signed-in"
        aria-busy={busy}
        className="flex flex-col items-center gap-3"
      >
        <p>Signed in as {me.email}</p>
        <div className="flex gap-2">
          {canUsePasskey ? (
            <button
              type="button"
              onClick={handleAddPasskey}
              disabled={busy}
              className="rounded border border-neutral-300 px-3 py-1"
            >
              Add passkey
            </button>
          ) : null}
          <button
            type="button"
            onClick={handleSignOut}
            disabled={busy}
            className="rounded border border-neutral-300 px-3 py-1"
          >
            Sign out
          </button>
        </div>
        {error ? (
          <StatusMessage testId="signin-error">{error}</StatusMessage>
        ) : null}
      </div>
    );
  }

  if (mode?.pilot_invites_enabled) {
    return (
      <div data-testid="invite-only-signin" role="status" className="text-center">
        <p>Pilot sign-in uses the single-use link the facilitator sent you.</p>
        <p className="text-sm text-neutral-600">
          Open that link on this device. If it has expired, ask the facilitator
          for a new one.
        </p>
      </div>
    );
  }

  const canUseDev = mode?.dev_signin_enabled === true;
  if (!canUseDev && !canUsePasskey) {
    return (
      <StatusMessage testId="signin-unavailable">
        Sign-in is not configured. Ask the facilitator for an invite link.
      </StatusMessage>
    );
  }

  return (
    <div className="flex flex-col items-center gap-3">
      {canUseDev ? (
        <form
          onSubmit={handleDevSignin}
          data-testid="signin-form"
          aria-busy={busy}
          className="flex flex-col items-center gap-3"
        >
          <label htmlFor="email" className="text-sm">
            Email
          </label>
          <input
            id="email"
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
            className="rounded border border-neutral-300 px-3 py-1"
          />
          <button
            type="submit"
            disabled={busy}
            className="rounded border border-neutral-300 px-3 py-1"
          >
            Continue
          </button>
        </form>
      ) : null}
      {canUsePasskey ? (
        <button
          type="button"
          onClick={handlePasskeyLogin}
          disabled={busy}
          className="rounded border border-neutral-300 px-3 py-1"
        >
          Use passkey
        </button>
      ) : null}
      {error ? (
        <StatusMessage testId="signin-error">{error}</StatusMessage>
      ) : null}
    </div>
  );
}
