"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { SiteNav } from "@/components/SiteNav";
import { LoadingMessage, StatusMessage } from "@/components/StatusMessage";
import {
  LOCKER_PURPOSE,
  deleteAllCases,
  listCases,
  type CaseSummary,
} from "@/lib/locker";
import { grantConsent, hasActiveGrant, listGrants } from "@/lib/vault";

import { STATUS_META, STATUS_RECORDED_NOTE } from "./statusMeta";

export function CasesPage() {
  const [ready, setReady] = useState(false);
  const [consentGranted, setConsentGranted] = useState(false);
  const [cases, setCases] = useState<CaseSummary[]>([]);
  const [busy, setBusy] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [casesDeleted, setCasesDeleted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Loading the list is separate from every other action: a failed request
  // must not read as an empty locker, and a failure after consent was
  // recorded must not be reported as a consent failure.
  const [casesLoaded, setCasesLoaded] = useState(false);
  const [casesError, setCasesError] = useState<string | null>(null);

  async function loadCases() {
    setCasesError(null);
    try {
      setCases(await listCases());
      setCasesLoaded(true);
    } catch {
      setCasesLoaded(false);
      setCasesError("Could not load your cases.");
    }
  }

  async function handleRetry() {
    setBusy(true);
    try {
      await loadCases();
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    async function load() {
      try {
        const grants = await listGrants();
        const granted = hasActiveGrant(grants, LOCKER_PURPOSE);
        setConsentGranted(granted);
        if (granted) {
          await loadCases();
        }
      } catch {
        setError("Could not load your locker. Sign in and try again.");
      } finally {
        setReady(true);
      }
    }
    void load();
  }, []);

  async function handleGrant() {
    setBusy(true);
    setError(null);
    try {
      await grantConsent(LOCKER_PURPOSE);
      setConsentGranted(true);
      await loadCases();
    } catch {
      setError("Could not record consent.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteSavedCases() {
    setBusy(true);
    setError(null);
    try {
      await deleteAllCases();
      setCases([]);
      setCasesDeleted(true);
      setConfirmingDelete(false);
    } catch {
      setError("Could not delete your cases.");
    } finally {
      setBusy(false);
    }
  }

  if (!ready) {
    return (
      <main
        id="main"
        aria-busy="true"
        className="flex w-full max-w-2xl flex-col gap-6"
      >
        <h1 id="main-content" tabIndex={-1} className="text-xl font-semibold">Case locker</h1>
        <LoadingMessage testId="locker-loading" />
      </main>
    );
  }

  if (!consentGranted) {
    return (
      <main
        id="main"
        aria-busy={busy}
        className="flex w-full max-w-2xl flex-col gap-4"
      >
        <SiteNav />
        <h1 id="main-content" tabIndex={-1} className="text-xl font-semibold">Case locker</h1>
        <section
          data-testid="consent-gate"
          className="flex w-full max-w-md flex-col gap-3 rounded border border-neutral-200 px-4 py-6"
        >
          <p className="text-sm">
            RINAVI keeps your application packets here only after you allow
            it. You record every status change yourself; RINAVI never submits
            anything.
          </p>
          <button
            type="button"
            onClick={() => void handleGrant()}
            disabled={busy}
            className="rounded border border-neutral-300 px-3 py-1"
          >
            Allow application tracking
          </button>
          <div className="flex flex-col gap-2 border-t border-neutral-200 pt-3">
            <p className="text-sm">
              Deleting your cases is always available, with or without this
              permission.
            </p>
            {confirmingDelete ? (
              <div
                data-testid="delete-cases-confirm"
                className="flex flex-col gap-2 rounded border border-neutral-300 p-3"
              >
                <p className="text-sm">
                  This deletes every stored case and its journal. It cannot be
                  undone.
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void handleDeleteSavedCases()}
                    disabled={busy}
                    className="rounded border border-neutral-300 px-3 py-1"
                  >
                    Confirm delete all
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmingDelete(false)}
                    disabled={busy}
                    className="rounded border border-neutral-300 px-3 py-1"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmingDelete(true)}
                disabled={busy}
                className="rounded border border-neutral-300 px-3 py-1"
              >
                Delete all stored cases
              </button>
            )}
            {casesDeleted ? (
              <StatusMessage testId="cases-deleted" tone="notice">
                Stored cases deleted.
              </StatusMessage>
            ) : null}
          </div>
          {error ? (
            <StatusMessage testId="locker-error">{error}</StatusMessage>
          ) : null}
        </section>
      </main>
    );
  }

  return (
    <main
      id="main"
      aria-busy={busy}
      className="flex w-full max-w-2xl flex-col gap-6"
    >
      <SiteNav />
      <h1 id="main-content" tabIndex={-1} className="text-xl font-semibold">Case locker</h1>
      {casesError !== null ? (
        <>
          <StatusMessage testId="locker-load-error">{casesError}</StatusMessage>
          <button
            type="button"
            onClick={() => void handleRetry()}
            disabled={busy}
            className="self-start rounded border border-neutral-300 px-3 py-1"
          >
            Try again
          </button>
        </>
      ) : null}
      {cases.length === 0 ? (
        casesLoaded ? (
          <p data-testid="locker-empty" className="text-sm text-neutral-600">
            No applications in your locker yet. Finish a draft from Applications
            to start tracking it here.
          </p>
        ) : null
      ) : (
        <>
          <p
            data-testid="status-recorded-note"
            className="text-xs text-neutral-600"
          >
            {STATUS_RECORDED_NOTE}
          </p>
          <ul className="flex flex-col gap-2">
            {cases.map((caseRecord) => (
              <li
                key={caseRecord.id}
                data-testid="case-row"
                className="rounded border border-neutral-200 p-4"
              >
                <div className="flex items-center gap-3">
                  <Link
                    href={`/locker/${caseRecord.id}`}
                    className="font-medium underline"
                  >
                    {caseRecord.service_name}
                  </Link>
                  <span
                    className={`rounded-full px-3 py-1 text-xs ${STATUS_META[caseRecord.status].className}`}
                  >
                    {STATUS_META[caseRecord.status].label}
                  </span>
                </div>
                <p className="text-xs text-neutral-500">
                  Started {new Date(caseRecord.created_at).toLocaleDateString()}
                  {caseRecord.reference_number
                    ? ` · Reference ${caseRecord.reference_number}`
                    : ""}
                </p>
              </li>
            ))}
          </ul>
        </>
      )}
      {error !== null ? (
        <StatusMessage testId="locker-error">{error}</StatusMessage>
      ) : null}
    </main>
  );
}
