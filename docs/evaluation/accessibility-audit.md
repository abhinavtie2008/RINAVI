# Accessibility audit (WP11)

Date: 4 December 2026; print, text-spacing, long-string and offline/error-recovery
checks added 6 December 2026, plus the NVDA manual pass on the same day. A dated
follow-up on the upload-recovery messages (G8, PR #288) was added on 27 December 2026
after the 6 December manual pass; the 4 and 6 December records are kept as they stood,
with dated notes where a statement has since been superseded or was read too broadly.
Scope: `apps/web` on `main` at `81a37c6` plus the changes in this branch, against the
API on `http://localhost:8000`. The print and text-spacing checks use a mocked packet
response and a production build, so they need no API process; the offline-recovery check
runs against the compose demo stack.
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
| Print, text spacing, long strings | Playwright 1.65.1 | `apps/web/e2e/packet-print-spacing.spec.ts`: print media plus an A4 PDF; the WCAG 1.4.12 override at 1280 and 320; a 140-character unbroken value at 320 |
| Offline, timeout, error recovery | Playwright 1.65.1 | `apps/web/e2e/offline-recovery.spec.ts`: aborted upload, packet and draft requests followed by a retry; one request left unanswered to reach the client's 30 s timeout |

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

## 6 December 2026 addendum — packet print and spacing

`apps/web/e2e/packet-print-spacing.spec.ts` runs against the production build with a
mocked synthetic packet, so it does not need an API process. All three tests pass:

| Check | Result |
|---|---|
| Print rendering | Navigation and the print button are hidden under `print`; the packet heading, declaration and notice remain. Chromium produced a one-page A4 PDF (595.92 x 842.88 pt) with the complete packet text. The page now sets 16 mm print margins, keeps a section from splitting, and keeps a heading with its content. |
| Text spacing (1.4.12) | After applying 1.5 line height, 0.12em letter spacing, 0.16em word spacing and 2em paragraph spacing, the packet has no horizontal overflow at 1280 px or 320 px. |
| Long strings | A 140-character unbroken service name, field value, filename and step originally produced 1702 px of horizontal overflow at a 320 px viewport. `break-words` on the loaded packet main column now contains it with no horizontal overflow. |

This closes the two audit exceptions that were waiting for browser evidence. It does not
replace the screen-reader listen or the native OS file-picker check; both are recorded in the
manual pass below.

## 6 December 2026 addendum — offline, timeout and error recovery

> **Superseded in part on 27 December 2026.** The table below is the record of 6 December.
> Its failed-upload row quotes the message "Upload failed." and says nothing was stored;
> that was true of the code then. PR #288 replaces that message, and the follow-up section
> "27 December 2026 follow-up — upload validation and recovery (G8)" records what the
> citizen reads now. The Timeout row below was also read too broadly: see the note under
> the table. Until #288 is merged to `main`, `main` still shows the 6 December behaviour.

`apps/web/e2e/offline-recovery.spec.ts` runs against the compose demo stack and covers
the recovery half of 1B. All four tests pass (53.0 s):

| Case | Result |
|---|---|
| Failed upload | Aborting the upload request leaves `vault-error` ("Upload failed.", `role="alert"`), no notice and no document row, so a failed send never reads as success. Restoring the request and pressing Upload again stores the file and clears the alert without a reload. |
| Packet cannot load | Aborting `GET /api/v1/locker/cases/<id>` renders `packet-error` ("Could not load the packet.", `role="alert"`) with no partial packet and no print button. Once the API returns, a reload renders the frozen copy, the declaration and the "RINAVI does not submit applications" notice. |
| Draft cannot load | Aborting `GET /api/v1/applications/drafts/<id>` renders `draft-error` ("Could not load the draft.", `role="alert"`) instead of an empty form. A value saved before the drop is still there after the retry. |
| Timeout | A request that is never answered ends in the client's 30 s abort and then the same plain-language `vault-error`: no spinner stays and no raw `AbortError` reaches the page. The 30 s and 120 s bounds themselves are unit-tested in `src/lib/api.test.ts`. |

*Note added 27 December 2026 (a correction of what the Timeout row proves).* In
`offline-recovery.spec.ts` the request that is never answered is the vault **list** load
(`GET /api/v1/vault/documents`, started by a page reload), so the 30 s abort it proves
ends in "Could not load your vault. Sign in and try again.". It does not wait out an
upload. The 120 s upload limit and the upload timeout message are covered by unit tests
only (see the follow-up below).

**Scope.** Recovery is proven for a drop while the app shell is already loaded. A cold
load with no network at all would need an offline shell (a service worker), which this
build does not have and 1B does not claim.

This closes the offline/error-recovery item that was open against 1B. It does not replace
the screen-reader listen or the native OS file-picker check; the manual pass below heard the
same failure through NVDA.

## 6 December 2026 manual pass — NVDA

Owner-run listen on Windows with NVDA 2026.3.2 against the compose demo stack
(`http://localhost:3000`, Chromium). The signed-in journey — sign-in, vault consent and
upload, profile promotion and confirmation, applications, draft, locker and packet — was
announced with the expected names and roles, and nothing audible blocked the journey.
This is the screen-reader listen that axe and the keyboard tests cannot make: they check
the DOM, this checks what a person hears.

Two further checks were made in the same session.

- **Error announcement.** With the API container stopped, `/vault` announced the vault
  error ("Could not load your vault. Sign in and try again.") unprompted, without a focus
  move, so the failure is heard and not just drawn. After `docker compose … start backend`
  the same route loaded normally on the next attempt, and the same route was also walked
  with the API up to confirm the success path announces as before. This is the audible
  counterpart of the recovery spec's aborted-request case.
- **Operating-system file picker.** Driven with the keyboard alone: Space on the file
  control opened the Windows Open dialog, Tab and typing reached the file, Enter selected
  it, focus returned to the page, the chosen filename was announced before Upload, and the
  stored document was then announced as "Ready". The native dialog is outside the browser
  and cannot be scripted, so a person doing it by keyboard is the evidence.

That closes the picker row below. VoiceOver is the one remaining gap: there is no macOS
hardware available to the owner, so it is recorded as a dated exception rather than left
silently missing.

## 27 December 2026 follow-up — upload validation and recovery (G8)

This section is dated and additive. It records the accessibility-relevant evidence for the
upload messages changed by PR #288 (branch `fix/g8-citizen-error-recovery-ux`, head
`f35e326`), found by the G8 incident-support tabletop (PR #287, findings F1 and F6).
**Status:** PR #288 is not merged. These messages exist on that branch, not on `main`,
until it is merged. The results below are the ones recorded in that PR on 27 December
(both Playwright projects; the new and updated specs passed, 15 tests) and were read back
against the spec source for this note. The specs were **not re-run** for this
documentation change.

### What the citizen reads now

All upload failures are shown through `StatusMessage` as an error, which renders
`role="alert"` (assertive). A successful upload is still a `role="status"` notice. None of
the messages shows an API `detail`, an exception message or a response body. Sources:
`apps/web/src/features/vault/uploadMessages.ts` and `VaultPage.tsx`.

| Situation | Message | Kind |
|---|---|---|
| Empty file (422 `File is empty`) | "That file is empty, so there is nothing to read. Choose a document that is not empty: a PDF, PNG, JPEG or TXT file." | Definitive refusal |
| Unsupported file (415) | "Supported types: PDF, PNG, JPEG, TXT." (unchanged) | Definitive refusal |
| Over 10 MB (413) | "That file is larger than 10 MB." (unchanged) | Definitive refusal |
| Sign-in ended (401) | "RINAVI did not accept the upload because your sign-in has ended. Sign in again, then upload the file." | Definitive refusal |
| Rate limit (429) | "RINAVI did not accept the upload because there were too many in a short time. Wait a while, then try again." | Definitive refusal |
| Any other 4xx | "RINAVI did not accept this upload. Check the file, then try again." | Definitive refusal |
| No connection | "RINAVI could not reach the server, so it could not complete or confirm this upload. The file may or may not have been saved. Check your document list before trying again, so the same document is not added twice." | Outcome unknown |
| No reply in time | "RINAVI did not get a reply in time, so it could not complete or confirm this upload." plus the same two sentences | Outcome unknown |
| Server error (5xx) | "RINAVI ran into a problem and could not complete or confirm this upload." plus the same two sentences | Outcome unknown |
| Consent no longer active (403) | No message: the page returns to the consent gate | n/a |

Before this change, every case other than 413 and 415 read "Upload failed.", which gave no
next step and, after a lost reply, could be read as "nothing was saved". The unknown-outcome
messages deliberately never say that. When the outcome is unknown, the page also re-reads the
document list (an error in that read is ignored), so a file that did arrive is visible.

### What the browser tests do, and whether the failure was real

Playwright on Chromium (`^1.65.2` in `apps/web/package.json` on the PR branch). `upload-recovery.spec.ts` runs in the `desktop` project;
`upload-recovery.mobile.spec.ts` in the `mobile` project (390x844, touch). "Mocked" means a
request was intercepted with `page.route`; no backend process was stopped in any of them.

| Spec and case | Failure | What it asserts |
|---|---|---|
| `upload-recovery.spec.ts`: empty file, then a real file | **Real** backend 422 | Empty-file message, not the supported-types text; `role="alert"`; no document row; the next real upload shows Ready and clears the alert |
| same: unsupported file | **Real** backend 415 | Supported-types message; the word "empty" is absent |
| same: reply lost | **Mocked**: the request reaches the real backend and is stored (`route.fetch()`), then the response is dropped (`connectionreset`) | Unknown-outcome message with both instruction sentences; no "not saved" wording; `role="alert"`; no success notice; the re-read list shows exactly one `income.pdf` row |
| same: request never reaches the server | **Mocked**: aborted before it leaves the browser | "Could not reach the server" message; list stays empty; a retry adds exactly one document |
| same: server error | **Mocked**: a synthetic 503 response | Unconfirmed-outcome message; none of the response's internal text appears |
| same: keyboard retry | **Mocked**: aborted POST, then allowed | After choosing the file, focus the file input, Tab reaches "Upload document", Enter sends it; the alert is visible and not `aria-hidden`; a second keyboard attempt succeeds and clears the alert |
| same: delete confirmation | **Real** backend and profile | The confirmation text (document and what RINAVI read deleted; saved profile values stay; separate correction; cannot be undone); dismissing keeps the row; accepting leaves every profile value "Needs re-check — the source document was deleted" with Correct and Remove, and one can be removed on its own |
| same: axe scan | Empty file **real**; unconfirmed message **mocked** abort | `AxeBuilder` with tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22a`, `wcag22aa` on `/vault` with each message showing: no violations |
| `upload-recovery.mobile.spec.ts`: empty file | **Real** backend 422 | At 390 px the message fits inside the viewport, the page does not scroll sideways, the Upload button is at least 24 px, and the next upload works |
| same: reply lost | **Mocked**, as above | The long unknown-outcome message fits inside the viewport beside the refreshed list at 390 px, with the Delete button at least 24 px |
| same: delete confirmation | **Real** backend | Delete is at least 24 px; the confirmation is accepted by tap and its text includes the "Needs re-check" sentence; the empty-vault state fits at 390 px |
| `offline-recovery.spec.ts`: failed upload (updated) | **Mocked** abort before the request leaves the browser | New unknown-outcome text, `role="alert"`, no notice, empty list (true here because nothing was sent); a retry stores the file and clears the alert |

Limits of this evidence, stated plainly:

- **No test in PR #288 stops or kills the real backend.** Every outage, reply-loss and 5xx
  case above is an intercepted request. The G8 tabletop (PR #287) did run a real
  killed-process outage, but against the old "Upload failed." message, and its temporary
  spec was not committed; the new messages have not been exercised against a stopped API
  process.
- **The 120 s upload timeout and its message have no browser test.** The no-reply message is
  covered by unit tests (`uploadMessages.test.ts`, `VaultPage.test.tsx`) and the 120 s bound by
  `src/lib/api.test.ts`. The 30 s test in `offline-recovery.spec.ts` is about the list load
  (see the note above).
- **The keyboard check sets the file with `setInputFiles`.** It proves Tab order and Enter on
  the Upload button and that the alert is exposed in the DOM; the native file dialog is the
  6 December manual pass and was not repeated.
- **axe checks the DOM, not what is heard.** It covers the two messages named above, not every
  message in the table. It is automated and is not a conformance claim.
- **The NVDA listen on 6 December predates these messages.** It heard the vault load error;
  it did not hear any of the messages in the table. It has not been repeated.
- **VoiceOver was not tested.** The exception in the table below stands unchanged.
- The mobile spec uses Chromium touch emulation at 390 px, not a physical phone.

This follow-up does not change the verdict below. It is not a claim of full WCAG 2.2 AA
conformance, and it does not close the VoiceOver exception.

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
| VoiceOver listen (all eleven routes) | 1.3.1, 4.1.2 | No macOS hardware available to the owner, so the Safari/VoiceOver engine cannot be heard; the DOM roles are verified by axe and the NVDA listen covers the same journey on Chromium | Owner | Before G4 |
| Thicker visible focus ring (F6) | 2.4.7 already passes | The default outline works; a project-wide ring is a design improvement | Owner | Next design pass |
| Dark theme | 1.4.3 / 1.4.6 | There is no dark theme in this build; the old block was removed because it failed contrast | Owner | Next design pass |

## What this audit does not cover

The table above is the authoritative list of manual gates; it is repeated here only so a
reader who skips to this heading still sees it. Print rendering, text spacing, in-session
error recovery, the NVDA listen and the native OS picker are no longer on it: the 6 December
addenda and manual pass cover them. The VoiceOver listen is the one recorded exception, for
lack of macOS hardware. A cold load with no network (an offline shell) stays out of scope.
Low-bandwidth timings are a separate document: `low-bandwidth-matrix.md`.

## Verdict against the recorded bar

The recorded bar is WCAG 2.2 AA on the primary pages plus keyboard traversal. On the
tested routes:

- Automated axe: **zero violations at every impact level on all eleven routes**.
- Keyboard: sign-in, skip link, consent, upload, profile promote/confirm, draft, packet and
  case tracking all pass with Tab/Enter/Space, and the native picker was driven by keyboard
  in the manual pass.
- Reflow: the 390x844 and 320x640 journeys pass on vault, profile, draft and packet with no
  horizontal overflow and no undersized tap targets. The other routes were axe-scanned but
  not included in the mobile journey.
- Recovery: a failed upload, packet load and draft load each surface a plain-language
  `role="alert"` message and recover without a reload or lost work; a request that never
  answers ends in the same plain-language alert after the 30 s timeout. (As of 27 December
  2026 on the PR #288 branch, the upload message differs from the one recorded on
  6 December and says the outcome may be unknown; see the follow-up above. The 30 s case
  was the vault list load.)
- Screen reader: NVDA 2026.3.2 announced the primary journey and the vault error alert
  correctly on 6 December 2026, and the native picker was driven with the keyboard alone.
  VoiceOver is unreviewed (no macOS hardware) and is recorded as a dated exception.

This is enough to claim the automated, keyboard, reflow, print, text-spacing, recovery,
NVDA and native-picker evidence above. It is **not** a claim of full WCAG 2.2 AA
conformance: VoiceOver has not been heard and is recorded as an exception with an expiry,
and F6 remains an improvement rather than a failure.

## Reproduce

```powershell
cd apps/web
npm run build
npm run start
# in a second terminal
npx playwright test e2e/accessibility.spec.ts
npx playwright test e2e/keyboard.spec.ts e2e/keyboard-journey.spec.ts
npx playwright test e2e/citizen-flow.mobile.spec.ts
npx playwright test e2e/packet-print-spacing.spec.ts
```

The recovery spec needs the API, so start the demo stack instead of only the web app:

```powershell
docker compose -f infra/compose/compose.yaml up -d --wait
npx playwright test e2e/offline-recovery.spec.ts
```

The 27 December upload-recovery specs also need the API, and exist only on the PR #288
branch until it is merged:

```powershell
npx playwright test --project=desktop e2e/upload-recovery.spec.ts
npx playwright test --project=mobile e2e/upload-recovery.mobile.spec.ts
```
