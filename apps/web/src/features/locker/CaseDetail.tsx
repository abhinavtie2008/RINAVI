"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { SiteNav } from "@/components/SiteNav";
import { LoadingMessage, StatusMessage } from "@/components/StatusMessage";
import {
  LOCKER_PURPOSE,
  applyAgain,
  deleteCase,
  getCase,
  recordCaseEvent,
  type CaseEvent,
  type CaseEventInput,
  type CaseRecord,
} from "@/lib/locker";
import { usePageTitle } from "@/lib/page-title";
import { grantConsent, hasActiveGrant, listGrants } from "@/lib/vault";

import { STATUS_META, STATUS_RECORDED_NOTE } from "./statusMeta";

const SUGGESTED_LINKS_PREFIX = "rinavi:suggested-links:";

const UNCERTAIN_NOTICE =
  "Not sure whether it went through? Check the portal for your reference number before trying again — RINAVI cannot tell what happened on the portal.";

function eventLabel(event: CaseEvent): string {
  switch (event.type) {
    case "created":
      return "Application prepared";
    case "submitted": {
      const reference = (event.payload.reference_number as string | null) ?? null;
      return reference
        ? `Marked as submitted — reference ${reference}`
        : "Marked as submitted";
    }
    case "acknowledged": {
      const number =
        (event.payload.acknowledgement_number as string | null) ?? null;
      return number
        ? `Acknowledgement recorded — ${number}`
        : "Acknowledgement recorded";
    }
    case "outcome_received": {
      const notes = (event.payload.outcome_notes as string | null) ?? null;
      return notes ? `Outcome recorded — ${notes}` : "Outcome recorded";
    }
    case "deadline_updated": {
      const deadline = (event.payload.deadline_at as string | null) ?? null;
      return deadline ? `Deadline updated — ${deadline}` : "Deadline cleared";
    }
    case "abandoned":
      return "Marked as abandoned";
    case "uncertain":
      return "Marked as uncertain";
    default:
      return event.type;
  }
}

export function CaseDetail({ caseId }: { caseId: string }) {
  const router = useRouter();
  const [record, setRecord] = useState<CaseRecord | null>(null);
  const [reference, setReference] = useState("");
  const [acknowledgement, setAcknowledgement] = useState("");
  const [outcomeNotes, setOutcomeNotes] = useState("");
  const [deadline, setDeadline] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [ready, setReady] = useState(false);
  const [trackingGranted, setTrackingGranted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  usePageTitle(record?.reference_number ?? record?.service_name, "Case");

  // Every locker endpoint requires `locker.tracking`, so this page has to ask
  // for it just like /locker does. Finishing a draft lands the citizen here
  // directly, and without the gate that first visit showed only "Could not
  // load the case." while the API returned 403.
  useEffect(() => {
    async function load() {
      try {
        const grants = await listGrants();
        const granted = hasActiveGrant(grants, LOCKER_PURPOSE);
        setTrackingGranted(granted);
        if (granted) {
          setRecord(await getCase(caseId));
        }
      } catch {
        setError("Could not load the case.");
      } finally {
        setReady(true);
      }
    }
    void load();
  }, [caseId]);

  async function handleGrantTracking() {
    setBusy(true);
    setError(null);
    try {
      await grantConsent(LOCKER_PURPOSE);
      setTrackingGranted(true);
      setRecord(await getCase(caseId));
    } catch {
      setError("Could not record consent.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRecord(event: CaseEventInput) {
    if (record === null) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      setRecord(await recordCaseEvent(record.id, event));
    } catch {
      setError("Could not record the update.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (record === null) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await deleteCase(record.id);
      router.push("/locker");
    } catch {
      setError("Could not delete the case.");
      setBusy(false);
    }
  }

  async function handleApplyAgain() {
    if (record === null) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await applyAgain(record.id);
      try {
        window.sessionStorage.setItem(
          `${SUGGESTED_LINKS_PREFIX}${result.draft.id}`,
          JSON.stringify(result.suggested_links),
        );
      } catch {
        // Storage can be blocked or full. The draft already exists, so open it
        // without the suggestions rather than report a failure that invites a
        // duplicate draft.
      }
      router.push(`/applications/${result.draft.id}`);
    } catch {
      setError("Could not start a new application.");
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
        <h1 id="main-content" tabIndex={-1} className="text-xl font-semibold">Case</h1>
        <LoadingMessage testId="case-loading" />
      </main>
    );
  }

  if (!trackingGranted) {
    return (
      <main
        id="main"
        aria-busy={busy}
        className="flex w-full max-w-2xl flex-col gap-4"
      >
        <SiteNav />
        <h1 id="main-content" tabIndex={-1} className="text-xl font-semibold">Case</h1>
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
            onClick={() => void handleGrantTracking()}
            disabled={busy}
            className="rounded border border-neutral-300 px-3 py-1"
          >
            Allow application tracking
          </button>
          <div className="flex flex-col gap-2 border-t border-neutral-200 pt-3">
            <p className="text-sm">
              Deleting your stored cases is always available, with or without
              this permission.
            </p>
            <Link href="/locker" className="text-sm underline">
              Go to the case locker to delete stored cases
            </Link>
          </div>
          {error ? (
            <StatusMessage testId="case-error">{error}</StatusMessage>
          ) : null}
        </section>
      </main>
    );
  }

  if (record === null) {
    return (
      <main id="main" className="flex w-full max-w-2xl flex-col gap-6">
        <h1 id="main-content" tabIndex={-1} className="text-xl font-semibold">Case</h1>
        {error ? (
          <StatusMessage testId="case-error">{error}</StatusMessage>
        ) : (
          <LoadingMessage testId="case-loading" />
        )}
      </main>
    );
  }

  const meta = STATUS_META[record.status];
  const snapshot = record.packet_snapshot;
  const journal = [...record.events].reverse();

  return (
    <main
      id="main"
      aria-busy={busy}
      className="flex w-full max-w-2xl flex-col gap-6"
    >
      <SiteNav />
      <header className="flex flex-col gap-1">
        <div className="flex items-center gap-3">
          <h1 id="main-content" tabIndex={-1} className="text-xl font-semibold">{record.service_name}</h1>
          <span
            data-testid="case-status-chip"
            className={`rounded-full px-3 py-1 text-xs ${meta.className}`}
          >
            {meta.label}
          </span>
        </div>
        <p className="text-xs text-neutral-500">
          Pack {record.pack_version} · Prepared{" "}
          {new Date(record.created_at).toLocaleDateString()}
        </p>
        <p
          data-testid="status-recorded-note"
          className="text-xs text-neutral-600"
        >
          {STATUS_RECORDED_NOTE}
        </p>
      </header>

      <section className="flex flex-col gap-2 rounded border border-neutral-200 p-4 text-sm">
        <p>
          <span className="font-medium">Reference number:</span>{" "}
          {record.reference_number ?? "Not recorded"}
        </p>
        <p>
          <span className="font-medium">Acknowledgement number:</span>{" "}
          {record.acknowledgement_number ?? "Not recorded"}
        </p>
        {record.status === "submitted" &&
        record.acknowledgement_number === null ? (
          <p data-testid="acknowledgement-note" className="text-neutral-600">
            {snapshot.acknowledgement_guidance}
          </p>
        ) : null}
        <p>
          <span className="font-medium">Deadline:</span>{" "}
          {record.deadline_at ?? "No deadline recorded"}
        </p>
        {record.outcome_notes ? (
          <p>
            <span className="font-medium">Outcome:</span> {record.outcome_notes}
          </p>
        ) : null}
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="font-medium">Journal</h2>
        <ul data-testid="case-journal" className="flex flex-col gap-2">
          {journal.map((event) => (
            <li
              key={event.id}
              data-testid="case-event"
              className="rounded border border-neutral-200 p-3 text-sm"
            >
              <p>{eventLabel(event)}</p>
              <p className="text-xs text-neutral-500">
                {new Date(event.created_at).toLocaleString()}
              </p>
            </li>
          ))}
        </ul>
      </section>

      <section className="flex flex-col gap-4">
        <h2 className="font-medium">Record an update</h2>

        <div className="flex flex-col gap-2 rounded border border-neutral-200 p-4">
          <label htmlFor="reference-input" className="text-sm">
            Reference number (optional)
          </label>
          <div className="flex gap-2">
            <input
              id="reference-input"
              value={reference}
              onChange={(event) => setReference(event.target.value)}
              className="min-w-0 flex-1 rounded border border-neutral-300 px-2 py-1 text-sm"
            />
            <button
              type="button"
              onClick={() =>
                void handleRecord({
                  type: "submitted",
                  reference_number: reference === "" ? null : reference,
                })
              }
              disabled={busy}
              className="rounded border border-neutral-300 px-3 py-1"
            >
              Mark as submitted
            </button>
          </div>
        </div>

        <div className="flex flex-col gap-2 rounded border border-neutral-200 p-4">
          <label htmlFor="ack-input" className="text-sm">
            Acknowledgement number (optional)
          </label>
          <div className="flex gap-2">
            <input
              id="ack-input"
              value={acknowledgement}
              onChange={(event) => setAcknowledgement(event.target.value)}
              className="min-w-0 flex-1 rounded border border-neutral-300 px-2 py-1 text-sm"
            />
            <button
              type="button"
              onClick={() =>
                void handleRecord({
                  type: "acknowledged",
                  acknowledgement_number:
                    acknowledgement === "" ? null : acknowledgement,
                })
              }
              disabled={busy}
              className="rounded border border-neutral-300 px-3 py-1"
            >
              Mark as acknowledged
            </button>
          </div>
        </div>

        <div className="flex flex-col gap-2 rounded border border-neutral-200 p-4">
          <label htmlFor="outcome-input" className="text-sm">
            Outcome notes
          </label>
          <textarea
            id="outcome-input"
            value={outcomeNotes}
            onChange={(event) => setOutcomeNotes(event.target.value)}
            rows={3}
            className="rounded border border-neutral-300 px-2 py-1 text-sm"
          />
          <button
            type="button"
            onClick={() =>
              void handleRecord({
                type: "outcome_received",
                outcome_notes: outcomeNotes === "" ? null : outcomeNotes,
              })
            }
            disabled={busy}
            className="self-start rounded border border-neutral-300 px-3 py-1"
          >
            Mark as outcome received
          </button>
        </div>

        <div className="flex flex-col gap-2 rounded border border-neutral-200 p-4">
          <label htmlFor="deadline-input" className="text-sm">
            Deadline
          </label>
          <div className="flex gap-2">
            <input
              id="deadline-input"
              type="date"
              value={deadline}
              onChange={(event) => setDeadline(event.target.value)}
              className="rounded border border-neutral-300 px-2 py-1 text-sm"
            />
            <button
              type="button"
              onClick={() =>
                void handleRecord({
                  type: "deadline_updated",
                  deadline_at: deadline === "" ? null : deadline,
                })
              }
              disabled={busy || deadline === ""}
              className="rounded border border-neutral-300 px-3 py-1"
            >
              Set deadline
            </button>
            <button
              type="button"
              onClick={() =>
                void handleRecord({ type: "deadline_updated", deadline_at: null })
              }
              disabled={busy}
              className="rounded border border-neutral-300 px-3 py-1"
            >
              Clear deadline
            </button>
          </div>
        </div>

        <div className="flex flex-col gap-2 rounded border border-neutral-200 p-4">
          <p className="text-sm text-neutral-600">{UNCERTAIN_NOTICE}</p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void handleRecord({ type: "uncertain" })}
              disabled={busy}
              className="rounded border border-neutral-300 px-3 py-1"
            >
              Mark as uncertain
            </button>
            <button
              type="button"
              onClick={() => void handleRecord({ type: "abandoned" })}
              disabled={busy}
              className="rounded border border-neutral-300 px-3 py-1"
            >
              Mark as abandoned
            </button>
          </div>
        </div>

        {record.status === "submitted" ? (
          <p
            data-testid="portal-down-guidance"
            className="text-sm text-neutral-600"
          >
            {snapshot.portal_down_guidance}
          </p>
        ) : null}
      </section>

      {error ? (
        <StatusMessage testId="case-error">{error}</StatusMessage>
      ) : null}

      <div className="flex gap-2">
        <Link
          data-testid="packet-link"
          href={`/locker/${record.id}/packet`}
          className="rounded border border-neutral-300 px-3 py-1 text-sm underline"
        >
          View packet
        </Link>
        <button
          type="button"
          data-testid="apply-again"
          onClick={() => void handleApplyAgain()}
          disabled={busy}
          className="rounded border border-neutral-300 px-3 py-1 text-sm"
        >
          Apply again
        </button>
        <button
          type="button"
          data-testid="start-delete"
          onClick={() => setConfirmingDelete(true)}
          disabled={busy || confirmingDelete}
          className="rounded border border-neutral-300 px-3 py-1 text-sm"
        >
          Delete this case
        </button>
      </div>

      {confirmingDelete ? (
        <section
          data-testid="delete-confirmation"
          aria-labelledby="delete-heading"
          className="flex flex-col gap-3 rounded border border-neutral-300 px-4 py-3"
        >
          <h2 id="delete-heading" className="text-sm font-medium">
            Delete this case?
          </h2>
          <p className="text-sm">
            This permanently deletes the stored packet and journal for this
            case. It does not change anything on the portal.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              data-testid="confirm-delete"
              onClick={() => void handleDelete()}
              disabled={busy}
              className="rounded border border-neutral-300 px-3 py-1 text-sm"
            >
              Delete permanently
            </button>
            <button
              type="button"
              onClick={() => setConfirmingDelete(false)}
              disabled={busy}
              className="rounded border border-neutral-300 px-3 py-1 text-sm"
            >
              Cancel
            </button>
          </div>
        </section>
      ) : null}

      <p className="text-sm text-neutral-600">{snapshot.not_a_submission_notice}</p>
    </main>
  );
}
