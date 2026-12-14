import type { ReactNode } from "react";

/**
 * One line of status text that assistive technology announces when it appears.
 *
 * Errors are `role="alert"` (assertive), notices are `role="status"` (polite).
 * Ten pages used to render a plain `<p>` for these, which meant a failed
 * request or a finished action was visible but silent. Keeping one component
 * instead of ten copies is what stops the announcements drifting page by page.
 */
export function StatusMessage({
  testId,
  id,
  tone = "error",
  children,
}: {
  testId: string;
  // Lets a control point at its own message with aria-describedby.
  id?: string;
  tone?: "error" | "notice";
  children: ReactNode;
}) {
  return (
    <p
      id={id}
      data-testid={testId}
      role={tone === "error" ? "alert" : "status"}
      className={tone === "error" ? "text-sm text-red-700" : "text-sm"}
    >
      {children}
    </p>
  );
}

/**
 * The placeholder a page shows while its first request is in flight. It is a
 * polite status rather than plain text, so the change from "Loading…" to the
 * loaded content is announced instead of passing silently.
 */
export function LoadingMessage({ testId }: { testId: string }) {
  return (
    <p data-testid={testId} role="status" className="text-sm text-neutral-600">
      Loading…
    </p>
  );
}
