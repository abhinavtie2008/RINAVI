# Accessibility audit (WP11)

Date: 4 December 2026
Scope: `apps/web` on `main` at `81a37c6` plus the changes in this branch, against the
API on `http://localhost:8000`.
Data: synthetic only. One dev-sign-in account per run, two in-memory synthetic PDFs
(income and identity evidence), one draft, one completed case, and one packet. No real
documents and no portal contact.

## Method

| Tool | Version | How it ran |
|---|---|---|
| axe-core | 4.14.1 through `@axe-core/playwright` | `apps/web/e2e/accessibility.spec.ts`, WCAG tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22a`, `wcag22aa` |
| Playwright | 1.65.1 | Chromium, the running app, one worker |
| Keyboard | Playwright keyboard events | `apps/web/e2e/keyboard.spec.ts` (sign-in, skip link, consent) and `apps/web/e2e/keyboard-journey.spec.ts` (upload → profile → draft → packet), all Tab/Enter/Space |
| Reflow / tap targets | Playwright viewports | `apps/web/e2e/citizen-flow.mobile.spec.ts` at `390x844` and `320x640` (WCAG 1.4.10 reflow) |

The axe run covers every top-level route and the three object routes: `/`, `/catalog`,
`/applications`, `/locker`, `/vault`, `/profile`, `/consent`, `/account`,
`/applications/<draft>`, `/locker/<case>` and `/locker/<case>/packet`. The baseline
file is empty, so a new violation fails the suite instead of being grandfathered in.

Lighthouse was not rerun in this pass. The previous Lighthouse column is retired rather
than reused, because the routes and the shell have changed since it was measured.

## Results

`Violations` is every axe violation, not only serious/critical. All eleven routes returned
zero at every impact level.

| Route | axe violations | `<main>` | `<h1>` | Keyboard / reflow note |
|---|---|---|---|---|
| `/` | 0 | yes | yes | sign-in completed with Tab/Enter |
| `/catalog` | 0 | yes | yes | axe only |
| `/applications` | 0 | yes | yes | keyboard consent, service picker and start button |
| `/locker` | 0 | yes | yes | axe only |
| `/vault` | 0 | yes | yes | skip link, consent gate, upload; reflow 320 |
| `/profile` | 0 | yes | yes | keyboard promote and six confirms; reflow 320 |
| `/consent` | 0 | yes | yes | axe only |
| `/account` | 0 | yes | yes | axe only |
| `/applications/<draft>` | 0 | yes | yes | keyboard purpose, three attachments, declaration and completion; reflow 320 |
| `/locker/<case>` | 0 | yes | yes | keyboard tracking consent |
| `/locker/<case>/packet` | 0 | yes | yes | reflow 320; opened with Enter |

The 320 px run is the reflow check: 320 CSS px is what 400% zoom leaves in a 1280 px
window. It also enforces the 24x24 px tap-target floor at the narrower width.

## Findings

### F1 — Dark mode made text unreadable (resolved)

The dark `prefers-color-scheme` block was removed. The app now has one light palette,
which is the palette every component was designed for. The comment in
`apps/web/src/app/globals.css` records why. A dark theme remains future design work, not
an accessibility regression in the current build.

### F2 — Six routes had no main landmark (resolved)

Every route now renders one `<main id="main">`. axe reports no landmark violation on any
of the eleven routes.

### F3 — Four routes had no h1 (resolved)

Every route now has one `<h1>`. In addition, each `<h1>` carries `id="main-content"` and
`tabIndex={-1}`, which gives the skip link a real destination after the nav.

### F4 — Status messages were silent (resolved)

`StatusMessage` renders errors as `role="alert"` and notices as `role="status"`;
`LoadingMessage` is `role="status"`. Page containers set `aria-busy` while a request is in
flight. The shared component is covered by `StatusMessage.test.tsx`.

### F5 — No skip link, and the first one pointed at the wrong element (resolved)

`SiteNav` now renders a "Skip to main content" link that targets `#main-content`. The
earlier link targeted `#main`, which contains the nav itself, so it did not actually
bypass the repeated block; `keyboard.spec.ts` proves that Tab after the skip lands on
the document-consent button, not back in the nav. `/vault` and `/profile` render
`SiteNav` too, so the inner pages have the same navigation and skip link as the rest of
the signed-in shell. On `/applications` and `/locker` the h1 had been rendered before
the nav, so the skip link pointed backwards and the next Tab returned to it; the nav
now precedes the h1 there, and the keyboard test covers both routes.

### F6 — Focus indicator is still the browser default (open, not an AA failure)

Focus remains visible, so WCAG 2.2 SC 2.4.7 passes. The default outline is thin; a
project-wide `focus-visible` ring would improve it but is a design decision, not a
blocker for AA.

## What passed

- Every form control has a programmatic label; axe `label` passes on all routes.
- Tab order follows DOM order and there is no positive `tabindex`.
- `<html lang="en">`, a document title, and a sensible heading outline on detail pages.
- No dialogs, modals, carousels, autoplaying media or animated transitions, so there is
  no focus trap or motion to report.
- No content images; the only image is the development-only Next.js dev-tools button.
- Zero axe violations on all eleven routes at every impact level.

## Exceptions and manual gates

These are explicit, owned and dated rather than silently missing. None of them is a known
AA failure.

| Item | Criterion | Why it is manual | Owner | Expiry |
|---|---|---|---|---|
| Operating-system file picker | 2.1.1 | The native picker is outside the browser; the labelled input and the upload/attach buttons are keyboard-driven, but choosing the file is injected in the test | Owner | Before G4 |
| Screen-reader pass with NVDA and VoiceOver | 1.3.1, 4.1.2 | Requires a human listening to the announcements; the DOM roles are verified, not heard | Owner | Before G4 |
| Print preview of `/locker/<case>/packet` | print-only layout | Browser print rendering is not exercised by axe | Engineering | Before G4 |
| Text-spacing override (1.4.12) | 1.4.12 | Not measured with a user stylesheet | Engineering | Before G4 |
| Thicker visible focus ring (F6) | 2.4.7 already passes | The default outline works; a project-wide ring is a design improvement | Owner | Next design pass |
| Dark theme | 1.4.3 / 1.4.6 | There is no dark theme in this build; the old block was removed because it failed contrast | Owner | Next design pass |

## What this audit does not cover

The table above is the authoritative list of manual gates; it is repeated here only so a
reader who skips to this heading still sees it. Low-bandwidth timings are a separate
document: `low-bandwidth-matrix.md`.

## Verdict against the recorded bar

The recorded bar is WCAG 2.2 AA on the primary pages plus keyboard traversal. On the
tested routes:

- Automated axe: **zero violations at every impact level on all eleven routes**.
- Keyboard: sign-in, skip link, consent, upload, profile promote/confirm, draft, packet and
  case tracking all pass with Tab/Enter/Space. Only the native OS file picker is manual.
- Reflow: the 390x844 and 320x640 journeys pass on vault, profile, draft and packet with no
  horizontal overflow and no undersized tap targets. The other routes were axe-scanned but
  not included in the mobile journey.

This is enough to claim the automated, keyboard and reflow evidence above. It is **not** a
claim of full WCAG 2.2 AA conformance: the screen-reader pass, the OS-picker journey and the
print check remain manual, and F6 remains an improvement rather than a failure.

## Reproduce

```powershell
cd apps/web
npx playwright test e2e/accessibility.spec.ts
npx playwright test e2e/keyboard.spec.ts e2e/keyboard-journey.spec.ts
npx playwright test e2e/citizen-flow.mobile.spec.ts
```
