// Carries out a plan, one write at a time, up to a batch limit. A write whose
// outcome is unknown is never repeated: the next run finds the marker instead.
import { type IssueSink, SinkError, type SinkErrorKind } from "../github/issue-sink.ts";
import {
  fingerprintOf,
  isOwnIssue,
  LABEL_BOT,
  LABEL_SOURCE,
  STATUS_OPEN,
  STATUS_RESOLVED,
} from "./issues.ts";
import type { PlannedChange, SyncPlan } from "./plan.ts";

export interface ApplyOptions {
  botLogin: string;
  batchSize: number;
  sleep?: (ms: number) => Promise<void>;
}

export interface ApplyOutcome {
  created: number;
  updated: number;
  resolved: number;
  alreadyExisted: number;
  /** Changed by someone since the plan, so left alone. */
  skipped: number;
  failed: number;
  remaining: number;
  failure: SinkErrorKind | null;
}

const ATTEMPTS = 3;
// Enough refusals in one run means something is wrong with the run itself.
const MAX_REFUSED = 5;
const MAX_WAIT_MS = 5 * 60_000;
// GitHub asks for at least a second between writes.
const PAUSE_MS = 1000;
const EVENT = /^<!-- rinavi-bot:event=(resolved|reopened) -->/;

export async function applyPlan(plan: SyncPlan, sink: IssueSink, options: ApplyOptions): Promise<ApplyOutcome> {
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const outcome: ApplyOutcome = { created: 0, updated: 0, resolved: 0, alreadyExisted: 0, skipped: 0, failed: 0, remaining: 0, failure: null };

  /** Retries only a rate limit, which means GitHub did not carry the write out. */
  async function write<T>(action: () => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        const result = await action();
        await sleep(PAUSE_MS);
        return result;
      } catch (error) {
        if (!(error instanceof SinkError) || error.kind !== "rate_limited" || attempt === ATTEMPTS) throw error;
        await sleep(Math.min(error.retryAfterMs, MAX_WAIT_MS));
      }
    }
  }

  async function change(planned: PlannedChange): Promise<boolean> {
    // Read again: the plan's copy may be minutes old.
    const decided = planned.decide(await sink.getIssue(planned.number));
    if (decided === null) {
      outcome.skipped += 1;
      return false;
    }
    const { comment, patch } = decided;
    if (comment) {
      // Comment first, so a status never changes unexplained; once per event.
      const last = (await sink.listComments(planned.number))
        .filter((c) => c.authorType === "Bot" && c.authorLogin === options.botLogin)
        .map((c) => EVENT.exec(c.body)?.[1])
        .findLast((event) => event !== undefined);
      if (last !== comment.event) {
        const body = `<!-- rinavi-bot:event=${comment.event} -->\n${comment.text}`;
        await write(() => sink.addComment(planned.number, body));
      }
    }
    await write(() => sink.updateIssue(planned.number, patch));
    return true;
  }

  const operations: Array<() => Promise<void>> = [
    ...plan.updates.map((u) => async () => {
      if (await change(u)) outcome.updated += 1;
    }),
    ...plan.creates.map((c) => async () => {
      const created = await write(async () => {
        // Looked up again on every attempt, just before the create.
        const recent = await sink.listRecentIssues();
        const exists = recent.some(
          (i) => isOwnIssue(i, options.botLogin) && fingerprintOf(i.body) === c.fingerprint,
        );
        if (exists) return false;
        await sink.createIssue(c.draft);
        return true;
      });
      if (created) outcome.created += 1;
      else outcome.alreadyExisted += 1;
    }),
    ...plan.resolutions.map((r) => async () => {
      if (await change(r)) outcome.resolved += 1;
    }),
  ];

  let done = 0;
  try {
    const labels = [
      ...plan.creates.flatMap((c) => c.draft.labels),
      ...(plan.updates.length > 0 ? [LABEL_BOT, LABEL_SOURCE, STATUS_OPEN] : []),
      ...(plan.resolutions.length > 0 ? [STATUS_RESOLVED] : []),
    ];
    if (operations.length > 0) await sink.ensureLabels([...new Set(labels)]);
    for (const operation of operations) {
      if (done === options.batchSize || outcome.failed === MAX_REFUSED) break;
      try {
        await operation();
        done += 1;
      } catch (error) {
        // A refusal concerns one item; anything else stops the run.
        if (!(error instanceof SinkError) || error.kind !== "rejected") throw error;
        outcome.failed += 1;
        outcome.failure = error.kind;
      }
    }
  } catch (error) {
    if (!(error instanceof SinkError)) throw error;
    outcome.failure = error.kind;
  }
  outcome.remaining = operations.length - done;
  return outcome;
}
