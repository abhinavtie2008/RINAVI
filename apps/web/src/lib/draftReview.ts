import { ApiError } from "./api";
import type {
  Advisory,
  Draft,
  DraftValue,
  ValidationIssue,
} from "./applications";
import type { ProfileValue } from "./profile";

type Field = Draft["template_snapshot"]["fields"][number];

export type FieldSource = "profile" | "override" | "manual" | "empty";

export function fieldSource(entry: DraftValue | undefined): FieldSource {
  if (entry === undefined || entry.value.trim() === "") {
    return "empty";
  }
  if (entry.origin === "profile") {
    return "profile";
  }
  return entry.overrides_profile === true ? "override" : "manual";
}

/** Matches the words the exported text and the packet use for the same fact. */
export function sourceLabel(source: FieldSource): string {
  switch (source) {
    case "profile":
      return "From your profile";
    case "override":
      return "Entered by you, instead of your profile";
    case "manual":
      return "Entered by you";
    case "empty":
      return "Not filled in yet";
  }
}

/**
 * Help shown under a field before anything goes wrong. Dates and numbers are
 * the formats the validator is strict about (ASCII digits, ISO dates), so the
 * rule is written down instead of left to a message after the first failure.
 */
export function formatHint(format: string): string | null {
  switch (format) {
    case "date":
      return "Use the form YYYY-MM-DD, for example 1994-03-12.";
    case "numeric":
      return "Digits only, with no commas, spaces or currency symbols, for example 120000.";
    default:
      return null;
  }
}

/**
 * The inline message for one field. Format failures say what to type; the
 * other codes keep the API wording, which already says what to do.
 */
export function fieldIssueMessage(issue: ValidationIssue, field: Field): string {
  if (issue.code === "field_format_invalid") {
    const hint = formatHint(field.format) ?? "Check this value and enter it again.";
    return `That is not in the expected form. ${hint}`;
  }
  return issue.message;
}

/** One line for the list of things to fix, written so it reads alone. */
export function issueSummary(
  issue: ValidationIssue,
  draft: Draft,
): string {
  const snapshot = draft.template_snapshot;
  if (issue.field_id !== null) {
    const label =
      snapshot.fields.find((field) => field.id === issue.field_id)?.label ??
      "A field";
    switch (issue.code) {
      case "field_required":
        return `${label} is required.`;
      case "field_format_invalid":
        return `${label} is not in the expected form.`;
      case "value_not_source_linked":
        return `${label} differs from your confirmed profile value.`;
      case "value_diverges_from_profile":
        return `${label} no longer matches your confirmed profile.`;
      case "date_in_future":
        return `${label} is in the future.`;
      default:
        return `${label} needs attention.`;
    }
  }
  if (issue.group_id !== null) {
    const label =
      snapshot.checklist_groups.find((group) => group.id === issue.group_id)
        ?.label ?? "An evidence group";
    return issue.code === "document_unavailable"
      ? `A document attached to ${label} is no longer available.`
      : `${label} needs a document.`;
  }
  return issue.code === "declaration_missing"
    ? "The declaration is not confirmed."
    : issue.message;
}

/** One line for the list of things worth a second look. */
export function advisorySummary(advisory: Advisory, draft: Draft): string {
  const label =
    draft.template_snapshot.fields.find((field) => field.id === advisory.field_id)
      ?.label ?? "A field";
  return advisory.code === "name_differs_from_profile"
    ? `${label} differs from your confirmed profile name.`
    : `${label} is worth checking.`;
}

export type Progress = {
  detailsDone: number;
  detailsTotal: number;
  evidenceDone: number;
  evidenceTotal: number;
  declarationDone: boolean;
  issueCount: number;
};

/**
 * How far along the draft is, from the API's own validation so the page and the
 * finish rule cannot disagree: a required field counts once it has a value and
 * no open issue, an evidence group once it has no open issue.
 */
export function computeProgress(draft: Draft): Progress {
  const { fields, checklist_groups: groups } = draft.template_snapshot;
  const required = fields.filter((field) => field.required);
  const detailsDone = required.filter(
    (field) =>
      fieldSource(draft.values[field.id]) !== "empty" &&
      !draft.validation.some((issue) => issue.field_id === field.id),
  ).length;
  const requiredGroups = groups.filter(
    (group) => group.requirement === "at_least_one",
  );
  const evidenceDone = requiredGroups.filter(
    (group) => !draft.validation.some((issue) => issue.group_id === group.id),
  ).length;
  return {
    detailsDone,
    detailsTotal: required.length,
    evidenceDone,
    evidenceTotal: requiredGroups.length,
    declarationDone: !draft.validation.some(
      (issue) => issue.code === "declaration_missing",
    ),
    issueCount: draft.validation.length,
  };
}

export type ProfileState =
  | { kind: "confirmed"; value: string }
  | { kind: "needs_review" }
  | { kind: "needs_recheck" }
  | { kind: "missing" };

/** What the citizen's profile holds for a field's binding. */
export function profileStateFor(
  binding: string,
  values: ProfileValue[],
): ProfileState {
  const stored = values.find((value) => value.field_key === binding);
  if (stored === undefined) {
    return { kind: "missing" };
  }
  if (stored.status === "confirmed") {
    return { kind: "confirmed", value: stored.value };
  }
  return stored.status === "stale"
    ? { kind: "needs_recheck" }
    : { kind: "needs_review" };
}

/**
 * Why a field that could have come from the profile did not, or how what the
 * citizen typed relates to it. Null when there is nothing useful to add.
 * `profileAllowed` is null when the consent state could not be read.
 */
export function profileNote(
  entry: DraftValue | undefined,
  state: ProfileState | null,
  profileAllowed: boolean | null,
): string | null {
  if (entry?.origin === "profile") {
    return null;
  }
  if (entry?.overrides_profile === true) {
    return state?.kind === "confirmed"
      ? `You chose to keep your own value. Your confirmed profile says "${state.value}".`
      : null;
  }
  if (profileAllowed === false) {
    return entry === undefined
      ? "Profile storage is off, so this was not filled in from your profile."
      : null;
  }
  if (state === null) {
    return null;
  }
  switch (state.kind) {
    case "confirmed":
      if (entry === undefined) {
        return "Your profile has a confirmed value for this. Use Refresh from profile to fill it in.";
      }
      return entry.value.trim() === state.value.trim()
        ? "This matches your confirmed profile value. Use Refresh from profile to link it."
        : `Your confirmed profile says "${state.value}". You entered something different.`;
    case "needs_review":
      return entry === undefined
        ? "Your profile has a value for this that still needs review, so it was not used. Confirm it on the Profile page, or enter it here."
        : null;
    case "needs_recheck":
      return entry === undefined
        ? "Your profile has a value for this that needs a re-check, so it was not used. Re-check it on the Profile page, or enter it here."
        : null;
    case "missing":
      return null;
  }
}

/** One sentence on what Refresh from profile did. */
export function refreshSummary(
  before: Draft,
  after: Draft,
  profileAllowed: boolean | null,
): string {
  if (profileAllowed === false) {
    return "Profile storage is off, so nothing was refreshed. Your draft is unchanged.";
  }
  let changed = 0;
  for (const field of after.template_snapshot.fields) {
    const was = before.values[field.id];
    const now = after.values[field.id];
    if (was?.value !== now?.value || was?.origin !== now?.origin) {
      changed += 1;
    }
  }
  return changed === 0
    ? "Refreshed from your profile. Nothing changed."
    : `Refreshed from your profile. ${changed} ${changed === 1 ? "field" : "fields"} updated.`;
}

export type DraftAction =
  | "save"
  | "refresh"
  | "clear"
  | "link"
  | "unlink"
  | "declaration"
  | "preview"
  | "finish"
  | "delete";

function prefix(action: DraftAction, label: string): string {
  switch (action) {
    case "save":
      return `Could not save ${label}.`;
    case "refresh":
      return "Could not refresh from your profile.";
    case "clear":
      return `Could not clear ${label}.`;
    case "link":
      return "Could not attach the document.";
    case "unlink":
      return "Could not remove the document.";
    case "declaration":
      return "Could not update the declaration.";
    case "preview":
      return "Could not preview the draft.";
    case "finish":
      return "Could not finish the draft.";
    case "delete":
      return "Could not delete the draft.";
  }
}

/** A failed draft request as one message that says what to do next. */
export function describeDraftFailure(
  error: unknown,
  action: DraftAction,
  label = "the field",
): string {
  const lead = prefix(action, label);
  if (!(error instanceof ApiError)) {
    return `${lead} Could not reach RINAVI. Check your connection and try again. Anything you typed is still here.`;
  }
  if (error.status === 403 && error.message.includes("locker.tracking")) {
    return "Allow case tracking on the Consent page, then finish the draft.";
  }
  switch (true) {
    case error.status === 401:
      return `${lead} Your session has ended. Sign in again, then reload this page. Saved fields are kept.`;
    case error.status === 403:
      return `${lead} Application preparation is turned off on the Consent page, so nothing was changed. Allow it there to continue.`;
    case error.status === 404:
      return `${lead} This draft or field no longer exists. Go back to your applications and reload.`;
    case error.status === 409:
      return "Some required information is missing or needs fixing. The list at the top of the page shows what to fix.";
    case error.status === 422 && action === "link":
      return "That document cannot be attached to this group. Choose a document of the type the group asks for.";
    case error.status === 422:
      return `${lead} That field is collected only at the official portal.`;
    case error.status === 429:
      return `${lead} Too many requests in a short time. Wait a minute, then try again.`;
    case error.status >= 500:
      return `${lead} Something went wrong on our side. Try again in a moment. Anything you typed is still here.`;
    default:
      return `${lead} Try again.`;
  }
}
