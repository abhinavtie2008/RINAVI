# G9 — participant paperwork reconciliation and print-readiness audit

**Date of the audit:** 27–28 December 2026 · **Read against:** `main` @ `8f6c89f`
· **Companion:** [proposed redlines](g9-proposed-redlines-2026-12-27.md)

**G9 status: NOT CLEARED. The participant paperwork is not ready to print.**

This is a reading of the documents in the repository. No document it audits was
changed, nothing was printed, signed or attested, and no participant was
contacted. The private pilot folder, the private form pack, the session log and
the incident log were **not seen**, so nothing here confirms their contents. Not
legal advice.

Line numbers (`L35`) refer to `main` @ `8f6c89f`. All paths are from the
repository root.

## 1. Document inventory and activity classification

**A** is discovery (checklist item 82): citizen interviews about a past
application. **B** is the phase A synthetic-document usability pilot. The two have
separate cohorts (20–30 against 10–20), session lengths (45 minutes against
25–30) and purposes (`docs/discovery/README.md`).

| Document | Belongs to | Also used by | Read by the participant? |
|---|---|---|---|
| `docs/discovery/01-participant-briefing.md` | A | B: runbook §4 sends it at T−1 | Yes |
| `docs/discovery/02-recruitment-and-screening.md` | A | B: runbook G11 and §12 | Recruitment copy and screening questions |
| `docs/discovery/03-interview-guide.md` | A | B: runbook §12 | Spoken |
| `docs/discovery/04-facilitator-script.md` | A | B: runbook §4 applies §1–§3 and §5 "unchanged" | No |
| `docs/discovery/05-note-template-and-coding.md` | A | B: runbook §4 (T+2 h) | On request (briefing, "Can I see what you wrote?") |
| `docs/discovery/06` to `09` | A | — | No |
| `docs/discovery/10-participant-answer-sheet.md` and `.pdf` | A only ("discovery session") | Nothing says B uses it | No (capture form) |
| `docs/compliance/recording-consent.md` | B (titled "RINAVI pilot") | A uses it unchanged, pending a reviewer question | Yes, signed |
| `docs/compliance/pilot-plan.md`, `pilot-runbook.md` | B | — | No |
| `docs/compliance/privacy-notice-draft.md`, `terms-draft.md` | B | — | Yes, per the notice's own "how to use it" |
| `docs/compliance/retention-policy.md` | B | — | Linked from the notice |

**The main classification result: B has no participant briefing, facilitator
script, note template or answer sheet of its own.** It borrows A's, so A's
timings, framing, channels and old recording wording flow into the pilot
(findings G9-01 to G9-04).

## 2. Discrepancy matrix

**Approval** says who has to agree before the wording changes. *Neither* means an
editorial correction that only applies a decision already made (G9: no audio,
video or screen recording; three consent boxes) to a document that is not in the
legal-review set. It was still not applied here. *Owner (hold)* means editorial,
but the file is with the reviewer, so it waits for the review.
**Print** says whose paper copy is affected.

### 2.1 Activity separation and session procedure

| ID | Document | Location | Current wording | Conflict | Authority | Proposed correction | Approval | Print |
|---|---|---|---|---|---|---|---|---|
| G9-01 | `docs/discovery/01-participant-briefing.md`; `docs/compliance/pilot-runbook.md` | L18; L283 | "About 45 minutes. First I'll ask about the last time you applied" | The pilot sends the discovery briefing. A pilot session is 25–30 minutes with a 10-minute interview and a 10–15 minute walkthrough | `pilot-plan.md` §3–§4 | A separate pilot briefing (appendix F) | Owner + reviewer | Participant |
| G9-02 | `docs/compliance/pilot-runbook.md`; `docs/discovery/04-facilitator-script.md` | L285; L21–L31 | "§1–§3 and §5 apply unchanged" | The script has a 45-minute clock and a 25-minute interview | `pilot-plan.md` §4 | A separate pilot session checklist (appendix G) | Owner + reviewer | Facilitator |
| G9-03 | `docs/discovery/05-note-template-and-coding.md`; `docs/discovery/10-participant-answer-sheet.md` | §5 of the note; section F | No time-on-task, "would you use this" or "would you pay" field for a pilot session | The pilot measures time from sign-in to export and records trust answers | `pilot-plan.md` §4.4, §7 | A pilot note template with those fields (appendix G) | Owner | Facilitator |
| G9-04 | `docs/discovery/02-recruitment-and-screening.md` | L68, L71 | "in the last two years" disqualifies; "about 45 minutes" | The pilot plan states no prior-application criterion (§3), though its interview asks about a last attempt (§4); pilot sessions are shorter | `pilot-plan.md` §3 | A short pilot screening list; keep the 18+ question | Owner | None |
| G9-05 | `docs/compliance/pilot-plan.md` | L53–L56 | "1. Interview first (10 min)" then "2. Consent" | Interview notes would be taken before notes consent. Discovery takes consent first, and the notes script says to read it before the session | `recording-consent.md` §6; `docs/discovery/README.md` "Order of use" | Ask notes consent first, then interview. Say separately when the in-app product consent happens | Owner + reviewer | Facilitator |
| G9-06 | `docs/compliance/reviewer-brief.md`; `reviewer-answer-sheet.md` | L286; L146 | "discovery sessions (item 82) took interview notes" | `main` says no sessions have run (runbook G1; `docs/discovery/README.md` L104). Open PR #241 records seven AI-drafted group summaries of real interviews, with consent and deletion records not evidenced | Only the owner knows what happened | Confirm the facts, then make the documents agree before the reviewer relies on the sentence | Owner | None |
| G9-07 | `docs/compliance/privacy-notice-draft.md`; `terms-draft.md` | L9 | "the text a participant reads before signing in" | No runbook or script step presents the notice or terms, the web app has no page for either, and both hold unfilled placeholders | The notice itself; reviewer question R1 | Decide what is handed over, when, and add it to the checklist | Owner + reviewer | Participant |
| G9-08 | `docs/discovery/01-participant-briefing.md` | L70 | "Interview: yes, if the facilitator is fluent" (Hindi) | Phase A is English only | `reviewer-brief.md` "Phase A now" | English only in the pilot briefing; leave discovery as it is unless the owner says otherwise | Owner | Participant |

### 2.2 Recording and notes (decision G9)

| ID | Document | Location | Current wording | Conflict | Authority | Proposed correction | Approval | Print |
|---|---|---|---|---|---|---|---|---|
| G9-09 | `docs/discovery/01-participant-briefing.md` | L35 | "a form with six tick-boxes" | The form has three | `recording-consent.md` §5 | "three tick-boxes" | Neither | Participant |
| G9-10 | `docs/discovery/01-participant-briefing.md` | L35–L38 | "Notes and recording are separate"; "delete the notes and recording" | Nothing is recorded | G9 decision | Notes only (appendix A) | Neither | Participant |
| G9-11 | `docs/discovery/01-participant-briefing.md` | L57 | "read the six boxes aloud" | Three boxes | §5 of the form | "three boxes" | Neither | Facilitator |
| G9-12 | `docs/discovery/04-facilitator-script.md` | L25, L45 | "Six boxes"; "then the recording question for the demo only" | Three boxes; no recording question exists | G9; §5 of the form | Remove the recording question; "three" | Neither | Facilitator |
| G9-13 | `docs/discovery/04-facilitator-script.md` | L49–L50 | "Do not offer audio-only after a no (`recording-consent.md` §6)" | §6 now says there is no recording and no audio-only fallback | `recording-consent.md` §6 | Delete the bullet | Neither | Facilitator |
| G9-14 | `docs/discovery/04-facilitator-script.md` | L101–L102 | "The recording, if we made one, goes on [date]" | Nothing is recorded | G9 | "Your notes will be deleted by [date]" | Neither | Facilitator |
| G9-15 | `docs/discovery/04-facilitator-script.md` | L113 | "Stop recording immediately" | Nothing is recorded | `pilot-plan.md` §8 ("stop writing") | "Stop writing immediately" | Neither | Facilitator |
| G9-16 | `docs/discovery/04-facilitator-script.md` | L124 | "Announce when recording starts and stops" | Nothing is recorded | G9 | Delete the bullet | Neither | Facilitator |
| G9-17 | `docs/discovery/05-note-template-and-coding.md` | L4, L64 | "the recording is deleted at 90 days"; "may outlive the recording" | Recording deletion deadline | G9; `recording-consent.md` §3 | "the notes are deleted within 90 days"; "may outlive the notes" | Neither | Facilitator |
| G9-18 | `docs/discovery/05-note-template-and-coding.md` | L19–L20 | "recording-consent.md, 2026-11-19"; "audio Y/N · screen Y/N · video Y/N" | Stale version date; recording metadata | G9; form revised 12 December | Blank version field; drop audio, screen, video | Neither | Facilitator |
| G9-19 | `docs/discovery/10-participant-answer-sheet.md` | L18, L21, L140, L156 | "audio [ ] screen [ ] video [ ]"; "Recording deleted on" | Recording metadata. The sheet also has no "notes deleted on" field | G9; `recording-consent.md` §3 | Drop the three boxes; "Notes deleted on" | Neither | Facilitator |
| G9-20 | `docs/discovery/10-participant-answer-sheet.pdf` | pages 1 and 4 | Six consent boxes; "Recording deleted on" | Same as G9-19; the PDF is dated 6 December and its generator is not in the repository | G9 | Regenerate after G9-19; do not print the current file | Neither | Facilitator |
| G9-21 | `docs/discovery/02-recruitment-and-screening.md` | L59 | "recordings are deleted within 90 days" | Recruitment copy promises a recording | G9 | "notes are deleted within 90 days" | Owner (recruitment copy needs owner approval) | Posted copy |
| G9-22 | `docs/discovery/README.md`; `08-exit-criteria.md` | L52, L90; L17, L50 | "notes, recordings, screenshots"; "Recordings deleted or dated" | Recording references | G9 | Replace "recordings" with "notes" | Neither | None |
| G9-23 | `docs/discovery/README.md` | L94 | "titled *RINAVI pilot — recording and notes*" | The form is now titled "session notes" | `recording-consent.md` §5 | Quote the current title | Neither | None |
| G9-24 | `docs/compliance/pilot-plan.md` | L130 | "deletes media on schedule" | There is no media | G9 | "deletes notes and any screenshots" | Owner (hold) | None |

### 2.3 Local-only arrangement

| ID | Document | Location | Current wording | Conflict | Authority | Proposed correction | Approval | Print |
|---|---|---|---|---|---|---|---|---|
| G9-25 | `docs/discovery/04-facilitator-script.md` | L117–L126 | "some sessions will be over video" | For B, contradicts local-only. For A, nothing says whether the local-only scope applies to an interview | `reviewer-brief.md` "Phase A now" | Exclude from the pilot checklist. Owner decides whether discovery keeps video interviews, without an app demo over the call | Owner | Facilitator |
| G9-26 | `docs/discovery/04-facilitator-script.md` | L18 | "no notifications on the shared screen" | Assumes screen sharing | Local-only | "on the screen" | Neither | Facilitator |
| G9-27 | `docs/discovery/05`, `10`, `02` | 05 L17; 10 L15; 02 L33, L40, L94 | "video / in person"; "over a video call" | A video channel cannot apply to a pilot session | Local-only | Remove from pilot versions; owner decides for discovery | Owner | Posted copy, facilitator |
| G9-28 | `docs/compliance/pilot-runbook.md` | L34, L65 | "remote-supervised sessions, participants on their own devices"; "participant is on the call" | Local-only. Already disclosed to the reviewer as D-1 and D-2 (with `data-map.md` §7 and ADR-0004) | `reviewer-brief.md` D-1, D-2, R2 | Re-cut after R2 is answered (appendix E) | Owner + reviewer | Facilitator |
| G9-29 | `docs/compliance/pilot-runbook.md` | L176, L232, L244 (gate G4) | "from a device that is not the facilitator's, off the network" | The gate's own pass condition needs network access from another device, which local-only excludes. As written, G4 cannot be met in phase A | `reviewer-brief.md` "Phase A now" | Owner decides a local acceptance condition for G4. Not decided here | Owner + reviewer | None |
| G9-30 | `docs/compliance/pilot-runbook.md` | L376 | "if they used their own device" | Participants do not use their own device in phase A | Local-only; R2 | Re-word after R2 | Owner + reviewer | None |

### 2.4 Support and incidents

| ID | Document | Location | Current wording | Conflict | Authority | Proposed correction | Approval | Print |
|---|---|---|---|---|---|---|---|---|
| G9-31 | `docs/discovery/01-participant-briefing.md` | L46–L48 | "Email the support address I'll give you" | G8 finding F7: it never says not to send documents, ID numbers, passwords, OTPs or CAPTCHA information to support | Runbook §7 | Add the sentence (appendix B) | Owner | Participant |
| G9-32 | `docs/discovery/01-participant-briefing.md` | L46–L48 | "next working day, Monday to Friday" | Omits the hours, and that nobody connects to the participant's devices | Runbook §7 | Add "10:00–18:00 IST" and a no-remote-access sentence | Owner | Participant |
| G9-33 | `docs/compliance/pilot-runbook.md` | L311 | "Retry once. A second failure stops the pilot" | G8 finding F4: the app shows the same "try again" message on a second failure, so only the runbook tells the operator to stop | Runbook §5 and §8 | A facilitator checklist line (appendix B). App wording is a separate decision | Owner | Facilitator |
| G9-34 | `docs/compliance/pilot-runbook.md` | L365 | "delete the directory anyway" | G8 finding F5: it reads as permission to delete by hand, which the step table and the sign-out paragraph forbid. No step finishes a stuck deletion | Runbook §5 | Re-word and add a "finish a stuck deletion" step (appendix B) | Owner | None |
| G9-35 | `docs/discovery/04-facilitator-script.md` | whole file | No support, session log, wipe or incident-log step | A pilot facilitator following only the script would miss them | Runbook §4, §5, §7, §8 | In the pilot checklist (appendix G) | Owner | Facilitator |
| G9-36 | `docs/compliance/recording-consent.md`; `pilot-plan.md`; `docs/discovery/04-facilitator-script.md` | §7; L119–L120; L111 | "record the incident in `docs/evaluation/`" | The runbook says the incident log, which G9 keeps private. `docs/` is publicly served | Runbook §8; `wp8-pilot-readiness.md` follow-up on GitHub Pages | Decide: private log first, and whether any anonymised public record follows | Owner + reviewer | Facilitator |
| G9-37 | `docs/compliance/pilot-plan.md`; `privacy-notice-draft.md` | L118; L141 | "delete anything already uploaded ... at their request"; "if you ask us to" | The runbook deletes the document and account immediately, without a request | Runbook §8 (S1) against `pilot-plan.md` §8 | One rule, stated the same way everywhere. The runbook says policy documents win where they differ | Owner + reviewer | Participant |
| G9-38 | `docs/compliance/pilot-plan.md`; `recording-consent.md` | L123; L50 | "end the session" against "Withdrawal does not affect their participation" | It is not said whether this means withdrawing notes consent or product consent | Reviewer | Name each consent and what stops when it is withdrawn | Owner + reviewer | Participant |

### 2.5 Consent form (`docs/compliance/recording-consent.md`)

| ID | Location | Current wording | Conflict | Authority | Proposed correction | Approval | Print |
|---|---|---|---|---|---|---|---|
| G9-39 | L49; L66 | "within **[7] days**" in §4; "within 7 days" in the signed box | The period is an unfilled placeholder, yet the form states it as settled | Owner and reviewer | Settle the value, then use it in both places and in the briefing. **Blocks printing** | Owner + reviewer | Participant |
| G9-40 | L62 | "I have read ... the section above" | If only the §5 box is printed, there is no section above | The form | Print §1–§4 on the copy, or re-word (appendix C). **Blocks printing** | Owner + reviewer | Participant |
| G9-41 | L48–L49 | Withdraw "by email" | Neither copy of the form gives an address. The address is private and must not go in the repository | Runbook §7 | A blank line filled from the private rota at print time | Owner + reviewer | Participant |
| G9-42 | L76, L84–L86 | "records the answer in the session note" | A participant who refuses notes has no session note, so the refusal or verbal choice has nowhere to go | The form; `04` §2 | Record verbal choices on the form itself | Owner + reviewer | Participant |
| G9-43 | L17; L72 | Notes "On, unless the participant declines" against an unticked box | Opt-out in the table, opt-in on the form | Reviewer | State one model | Qualified reviewer | Participant |
| G9-44 | L39, L67, L95 | "on the facilitator's machine"; "on one machine"; "stay on this laptop" | G9 allows handwritten notes, and signed forms are paper | G9 | Say where paper is kept and how it is destroyed | Owner + reviewer | Participant |
| G9-45 | §3; `retention-policy.md` L48 | "pilot folder (notes, screenshots)" | No retention period for signed forms, the contact list, support mail, the session log or the incident log | Owner and reviewer | State a period for each. None is assumed here | Owner + reviewer | Participant |
| G9-46 | §5 header | "Participant: ____" beside "Participant code: P___" | The form links a name to the code used in the notes | `docs/discovery/README.md` rule 1 | Decide whether forms are filed apart from notes | Owner + reviewer | Participant |
| G9-47 | L82 | "Deletion due by ... Deleted on" | §4 promises written confirmation of a withdrawal deletion; no field records that it was sent | `recording-consent.md` §4 | Add "Confirmation sent on" | Owner + reviewer | Participant |
| G9-48 | L118 (§8) | "a named second person should" | The runbook says there is no second person. No one is proposed here | Runbook §1, §11 | Close the open item one way or the other | Owner + reviewer | None |
| G9-49 | `pilot-plan.md` L56 | "notes, optional screenshots, support messages" | The form has no support-messages choice and does have a quotes choice | §5 of the form | Align the list; say whether support messages need consent wording | Owner + reviewer | Participant |
| G9-50 | L34 | "participant 4" | Discovery and the rollup attribute as "P07" | `docs/discovery/README.md` rule 2 | Use the participant code form | Owner (hold) | Participant |

### 2.6 Screenshots, and the print pack

| ID | Document | Location | Current wording | Conflict | Authority | Proposed correction | Approval | Print |
|---|---|---|---|---|---|---|---|---|
| G9-51 | `docs/compliance/recording-consent.md` | L19, L74 | "Screenshots of the app when something breaks" | May not sit with "no screen recording". **Open as R1; not decided here** | Reviewer (R1) | Two versions for the reviewer (appendix D) | Owner + reviewer | Participant |
| G9-52 | `docs/compliance/pilot-runbook.md`; `recording-consent.md` | L425; §1 | "take a bug report with a screenshot of the prototype" | No step says who takes a screenshot or where it goes. Under local-only, a participant has no access to the prototype after the session | Local-only; R1 | Decide with R1 and R2 | Owner + reviewer | None |
| G9-53 | Private form pack (not in the repository) | runbook L249 | "two-copy form pack generated" on 6 December | The repository's form still had six boxes and recording wording until the change committed on 13 December (#258). The private pack **may** predate it. Not seen | G9 | Compare the pack with the approved form; regenerate. **Blocks printing** | Owner | Participant |
| G9-54 | No file | — | No pack version, print date or attestation wording is defined | G9 wants two printed copies and an owner attestation | Runbook §3 | Appendix H proposes fields and wording | Owner | Participant |
| G9-55 | `docs/compliance/pilot-runbook.md` | §3 G9, §5 | Session log and incident log "created"; only the wipe line has fields | The repository gives no fields for either log, so completeness cannot be checked | Runbook §4, §8 | Appendix H proposes fields | Owner | None |
| G9-56 | `docs/discovery/01-participant-briefing.md` | L18, L21 | "About 45 minutes" then "we'll still finish the hour" | Two different lengths | `docs/discovery/README.md` | "we'll still finish the session" | Neither | Participant |

## 3. Proposed redlines

In the [appendix](g9-proposed-redlines-2026-12-27.md). Nothing in it is applied,
published to participants or substituted for a current document.

## 4. Consent form as it stands

| Point | Current form | Open |
|---|---|---|
| Choices | Three: notes; anonymised quotes in internal write-ups; app screenshots | R1 (keep, edit or remove the optional two) |
| Required or optional | All three optional; taking part does not depend on any | G9-43 |
| Completable with no research-note consent | Yes: all boxes can be left empty and the session runs | G9-42 (verbal path) |
| Signature or verbal | Signature, or verbal consent recorded by the facilitator, plus a read-back line | G9-42 |
| Withdrawal | Any time, in session or by email; no reason needed | G9-38, G9-39, G9-41, G9-47 |
| Retention | Notes 90 days after the session, or at pilot close if sooner | G9-44, G9-45; §8 asks whether to align with close-out |
| Quotes | Anonymised, internal write-ups only, attributed by number | G9-50 |
| Screenshots | App only, never a document; off by default | G9-51, G9-52 |
| Copies | One for the participant, one for the pilot folder | G9-40 (what the copy must contain) |
| Deletion fields | "Deletion due by", "Deleted on" | G9-47 |
| Unresolved placeholders | `[7] days` in the form's §4; `[entity name]`, `[city]`, `[contact email]`, grievance officer, reply period, `[date]` and `[link]` in the privacy notice | Not filled here |

## 5. Owner decisions

1. **Pilot instruments:** write a separate pilot briefing, checklist and note template, or keep borrowing discovery's (G9-01 to G9-04, G9-08).
2. **Discovery facts:** what interviews have happened, and what consent records exist (G9-06). Settle this before the reviewer relies on it.
3. **Participant arrangement (R2)**, with the reviewer: which option in appendix E (G9-28, G9-30).
4. **Gate G4** under local-only (G9-29).
5. **Discovery over video:** allowed or not (G9-25, G9-27).
6. **F4, F5, F7** wording (G9-31, G9-33, G9-34), and hours and no-remote-access lines (G9-32).
7. **Incident record location** (G9-36) and one real-document deletion rule (G9-37), with the reviewer.
8. **Print pack:** version, print date, attestation and log fields (G9-53 to G9-55).

## 6. Legal-review questions

Already in the reviewer's pack: **R1** (what a notes-only session needs on paper;
quotes and screenshots), **R2** (the local arrangement), and whether discovery
may reuse the notes form.

Found here and **not** yet put to the reviewer as far as the brief shows:

- L1. Should notes consent come before the interview (G9-05)?
- L2. Is notes consent opt-in or opt-out (G9-43)?
- L3. Where is a verbal choice or refusal recorded (G9-42)?
- L4. What must the participant's copy contain: §1–§4, the entity, a withdrawal address (G9-40, G9-41)?
- L5. What withdrawal period replaces `[7] days`, and what retention applies to forms, contact details, support mail and logs (G9-39, G9-45)?
- L6. Which real-document and consent-withdrawal rules apply, and where is an incident recorded (G9-36 to G9-38)?

These were not added to the reviewer brief or answer sheet.

## 7. Print-readiness checklist

| Item | State | What is needed first |
|---|---|---|
| Consent form, two copies per participant | Awaiting qualified legal review (draft until G2) | G9-39, G9-40, G9-41, R1; then physical printing |
| Participant briefing | Awaiting owner decision | A pilot version (G9-01); G9-09, G9-10, G9-31 |
| Privacy notice and terms | Awaiting qualified legal review | R1; placeholders; whether they are handed over (G9-07) |
| Facilitator's session checklist | Awaiting owner decision | None exists for the pilot; proposal in appendix G |
| Session notes template | Awaiting owner decision | G9-03, G9-17 to G9-20; do not print the current PDF |
| Private session log | Awaiting physical execution (recorded as created on 6 December; not seen) | Fields, appendix H |
| Private incident log | Awaiting physical execution (same) | Fields, appendix H; G9-36 |
| Participant code and deletion-date fields | Prepared on the form | "Confirmation sent on" (G9-47); answer-sheet field (G9-19) |
| Final pack version and print date | Awaiting owner decision | Appendix H |
| Owner attestation | Awaiting owner decision, then physical execution | Wording proposed in appendix H; nothing signed |

**Prepared** (no decision needed to use as a draft): the three-box form's
structure, the runbook's wipe and support text, and this audit with its redlines.

## 8. Unresolved dependencies

- Item 83 / gate G2: the qualified reviewer is not yet engaged.
- R1 and R2.
- The `[7] days` period and the notice's other placeholders.
- The screenshot option.
- Gate G4's condition under local-only.
- The owner's facts on discovery sessions; open PR #241 changes runbook G1, `08-exit-criteria.md` and the discovery README.
- Open PRs #270 (reviewer brief and answer sheet) and #271 (threat model and readiness ledger) edit nearby documents. Their wording was not audited here; line numbers above may move if any of these merge.
- The private pack, private folder, logs and support address, none of which this audit saw.

## 9. G9 status

**NOT CLEARED.** The runbook records G9 as *PREPARED 2026-12-06*; that row is left
as it is. This audit finds that the paperwork cannot be printed yet: the form has
open placeholders and wording (G9-39 to G9-41), the pilot has no briefing of its
own (G9-01), and the private pack may predate the current form (G9-53). Printing,
two copies and the owner's attestation remain physical steps that have not
happened.
