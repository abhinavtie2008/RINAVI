# G9 — proposed redlines (appendix)

**PROPOSALS ONLY. Not approved, not in use, not to be printed or read to a
participant.** Companion to the
[G9 reconciliation report](g9-paperwork-reconciliation-2026-12-27.md), whose
finding IDs are used below. No audited document was changed. Bracketed values are
unfilled on purpose. Not legal advice.

## A. Editorial: applying decisions already made (discovery documents)

| Findings | File | Replace | With |
|---|---|---|---|
| G9-09, G9-10 | `01` briefing | "Notes and recording are separate ... within 7 days." | "**Notes are your choice.** Nothing is recorded: no audio, video or screen recording. There's a form with three tick-boxes. You can say no to all of them and we still do the session. You can also change your mind later, by email, and I'll delete my notes within [7] days." |
| G9-11 | `01` | "read the six boxes aloud" | "read the three boxes aloud" |
| G9-56 | `01` | "we'll still finish the hour" | "we'll still finish the session" |
| G9-12 | `04` script | "Six boxes, one at a time, signed; then the recording question for the demo only" | "Three boxes, one at a time, signed" |
| G9-12 | `04` | "six different things" | "three different things" |
| G9-13, G9-16 | `04` | the "If recording is refused" and "Announce when recording starts" bullets | delete |
| G9-14 | `04` | "The recording, if we made one, goes on [date]." | "My notes about today will be deleted by [date]." (leave out if no notes were agreed) |
| G9-15 | `04` | "Stop recording immediately" | "Stop writing immediately" |
| G9-26 | `04` | "on the shared screen" | "on the screen" |
| G9-17 | `05` | "the recording is deleted at 90 days"; "outlive the recording" | "the notes are deleted within 90 days"; "outlive the notes" |
| G9-18 | `05` | the `Consent instrument` and `Consent:` lines | `Consent instrument: recording-consent.md, version ______` and `Consent: notes Y/N · quotes Y/N · screenshots Y/N` |
| G9-19 | `10` answer sheet | the six-box line; "Recording deleted on"; hygiene line | "notes [ ]  quotes [ ]  screenshots [ ]"; "Notes deleted on"; "Notes deleted on schedule, or no notes taken" |
| G9-20 | `10` PDF | — | regenerate from the corrected sheet |
| G9-21 | `02` copy (owner approval) | "recordings are deleted within 90 days" | "notes are deleted within 90 days" |
| G9-22, G9-23 | discovery README, `08` | "recordings"; the old form title | "notes"; "RINAVI pilot — session notes" |

The `screenshots` field in the rows above follows whatever R1 decides.

## B. Owner decisions: support and incident wording

**G9-31, G9-32 (F7)** — add under "Questions afterwards":

> "Please never send me a document, a photo of a document, an ID number, a
> password, an OTP or a CAPTCHA, by email or any other way. If you do, I will
> delete it. I will never ask to connect to your phone or computer. Email is
> read Monday to Friday, 10:00–18:00 IST, and answered by the next working day.
> There is no help by message during a session."

**G9-33 (F4)** — facilitator line:

> "If account deletion fails, retry once. If it fails again, stop: do not press
> it a third time, do not start another participant, and record it in the
> incident log."

**G9-34 (F5)** — replace the end of "The key." paragraph:

> "A directory left behind after a wipe is still readable to the app and to
> anyone holding the key. Do not delete it by hand while database rows remain.
> Stop, fix the cause, run `scripts/wipe_session.py --user <participant-uuid>`
> again, then run `scripts/verify_wipe.py` and keep its output."

The session-wipe rehearsal found that re-running the script works; the owner
should confirm the sequence before it becomes procedure.

## C. Consent form — for the reviewer only

`recording-consent.md` is in the legal-review set. These are questions expressed
as wording, not edits.

| Finding | Possible wording |
|---|---|
| G9-39 | "within [withdrawal period] days" in §4, the signed box and the briefing, until the value is settled |
| G9-40 | Print §1–§4 above the box; or replace "the section above" with "the notes information I was given" |
| G9-41 | "To withdraw, email: ______________ (written in before this copy is handed over)" |
| G9-42 | "Choices given verbally: notes yes/no · quotes yes/no · screenshots yes/no — recorded on this form by the facilitator" |
| G9-44 | "Typed notes are kept on one machine; paper notes and signed forms are kept in [place]; all are destroyed by the deletion date" |
| G9-47 | "Deletion due by: ______  Deleted on: ______  Confirmation sent on: ______" |
| G9-50 | "attributed by participant code, for example P04" |

G9-43, G9-45, G9-46, G9-48 and G9-49 need an answer before wording can be drafted.

## D. Screenshots — two versions, neither chosen (R1)

**Version S-A: no screenshots.** The form has two boxes (notes; anonymised
quotes). Remove the screenshot row in §1, the third box, the screenshot mention
in §7, and screenshot references in the plan, runbook, retention policy and
templates. Blockers are described in words.

**Version S-B: app-only still screenshot, optional.** The form keeps the box,
with: "A still picture of the RINAVI screen only, showing the practice documents'
data. Taken by the facilitator on the facilitator's computer, shown to you before
it is kept, never of your face, your device or a real document, never video. It
is kept with the notes and deleted with them."

## E. Participant arrangement — options for R2, none chosen

**PROPOSALS requiring owner and legal approval. No option uses the participant's
own device or any network access to the application. None has been set up or
tested here.**

| Option | Proposed briefing wording | What else would change |
|---|---|---|
| R2-A: participant uses the operator's computer, operator present | "We meet in person. You use the prototype yourself on my computer while I sit beside you. You don't need to bring or use any device." | A separate browser profile per session; all other windows closed and notifications off |
| R2-B: separate screen, keyboard and mouse attached to the operator's computer | "We meet in person. You use a screen, keyboard and mouse connected to my computer." | As R2-A, plus setting up and checking the attached equipment so only the prototype is visible |
| R2-C: participant directs, operator types | "We meet in person. I operate my computer and do only what you tell me to." | Conflicts with "the facilitator does not click" and with the unaided-completion measure; `pilot-plan.md` §4 and §7 would need to change |

Under any option the invite link is opened on the operator's computer, and the
runbook's "on the call" and "their own device" wording and gate G4's off-network
condition need owner and reviewer decisions.

## F. Pilot briefing — draft for owner and reviewer (G9-01)

> **What this is.** A short test of a prototype that helps prepare a Delhi income
> certificate application. It is not a government website, and I am not connected
> to any government office.
>
> **What we'll do.** About 25–30 minutes, in English. First I ask about your last
> attempt. Then you try the prototype with two practice documents I give you,
> marked SPECIMEN. [Arrangement sentence from section E.]
>
> **Please don't** show, type or say your real name, address, income or Aadhaar
> number, or bring a real document. If a real one appears, we stop.
>
> **Nothing is submitted.** RINAVI prepares a draft. Only you could ever file an
> application, on the official portal, and not during this session.
>
> **Notes are your choice.** Nothing is recorded. The form has [number]
> tick-boxes. You can say no to all of them and still take part.
>
> **Your session account is deleted** at the end. A security record with nothing
> linking it to you remains, and a backup copy of it is destroyed when the pilot
> closes.
>
> [Support paragraph from section B.]
>
> **You can stop at any time,** for any reason or none.

## G. Pilot session checklist and notes fields — draft (G9-02, G9-03, G9-35)

**Before:** wipe line from the previous session complete · fresh browser profile ·
two SPECIMEN PDFs · prototype running on this machine · notifications off ·
approved form printed twice · pack version matches the log.

**Session:** age 18+ confirmed · briefing read · notes consent (before any note
is written) · interview, 10 minutes · product consent in the app · walkthrough,
10–15 minutes, facilitator does not click · close questions.

**Stop at once for:** a real document or real personal data; a portal password,
OTP or CAPTCHA; withdrawal; distress.

**After:** delete the account · run the wipe check · delete the export file ·
close and delete the browser profile · write the wipe line · note within the day.

**Notes fields:** participant code · date · form version · consent choices ·
deletion due · time from sign-in to export · reached export unaided (yes/no) ·
stalls with screen names · "NOT a submission" line noticed · would use it for a
real application · would pay, and for what · notes deleted on.

## H. Pack control — proposed fields (G9-54, G9-55)

- **Page footer:** "Pack version ______ · printed ______ · form version ______".
- **Session log, one line per session:** participant code · date · pack version ·
  form copies (2) · deletion due · wipe line done · notes deleted on ·
  confirmation sent on.
- **Incident log:** date and time · level (S1, S2, S3) · participant code ·
  what happened, with no personal data · what was deleted · what stopped ·
  follow-up.
- **Owner attestation (not to be signed until the form is approved):** "I printed
  pack version ______ on ______, two copies of the approved consent form per
  session. I checked it against the approved text. Name, signature, date."

The private folder's location, the support address and any key material are never
written in the repository.
