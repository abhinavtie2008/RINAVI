# Reviewer brief — WP2 legal/privacy review

**To:** the qualified legal/privacy reviewer (not yet engaged) ·
**From:** the pilot owner · **Date:** 2026-12-13 · **Against:** `main` @
`8f6c89fc0c928c1956da7253db6cc7bb31aa9379` (re-stamped at each re-cut; the exact
commit is in "Review baseline" below)
**Amended:** 2026-11-24 — the Hindi comprehension layer added to the review scope (ADR-0006).
**Amended:** 2026-11-25 — an answer sheet added before the decision box: what a reply has to cover.
**Amended:** 2026-12-04 — that answer sheet is also a fillable file, `reviewer-answer-sheet.md`; the brief remains the ask and the file adds no question. Re-checked against `main` @ `9318fe0` for the answer-sheet re-stamp; the questions are unchanged.
**Amended:** 2026-12-13 — re-cut for phase A as it now stands: **local-only, no internet-facing deployment and no remote participant access; notes only, no recording; English only.** The Cloudflare Tunnel is a future possibility, not part of this assessment, and the Hindi layer is planned, not built. Two arrangement questions (R1, R2), a future-access question (Q4(b)) and a "what we ask you to identify" list were added; Q1–Q5, the eight risks, the six portal items and the decision box are unchanged in substance. Nothing in this brief declares item 83 closed.

The reviewer's identity and engagement terms are held privately, not in this
repository; the note in `docs/compliance/README.md` records what is public and
what is not.

**The ask:** provide a written assessment of whether the **Phase A synthetic
pilot** is **Supportable**, **Supportable subject to conditions**, or **Not
advisable** — for the local-only, English-only, notes-only arrangement described
by the eight documents in this folder. This assesses the defined scope; it does
not authorise a pilot. The project owner makes that separate decision after all
remaining conditions and readiness gates are satisfied. Not legal advice.

We are **not** asking you to approve the wider RINAVI ecosystem, any hosted or
remote arrangement, the Hindi layer, or anything involving real citizen
documents. Those are separate, later reviews (see "Phase A now, and what comes
later").

## Review baseline

| | |
|---|---|
| Review preparation date | 13 December 2026 |
| Repository | `github.com/abhinavtie2008/RINAVI`, branch `main` |
| Exact commit this brief was checked against | `8f6c89fc0c928c1956da7253db6cc7bb31aa9379` |
| Earlier baselines | This brief and the answer sheet previously named `7e4b87e` and `9318fe0`, which did not match each other. Both now name the commit above. |
| Not in the baseline | Any pull request still open on that date. Where a document says a thing is built, it is built at this commit. |

The eight documents, and the date each was last changed in the repository at
this review baseline. Each document also carries its own older "date / against `main` @"
line, which records when it was first drafted and is not the baseline.

| Document | Last changed in the repository |
|---|---|
| `pilot-plan.md` | 2026-12-13 (drafted 2026-11-18) |
| `data-map.md` | 2026-12-13 (drafted 2026-11-19) |
| `privacy-notice-draft.md` | 2026-12-13 (drafted 2026-11-19) |
| `terms-draft.md` | 2026-12-13 (drafted 2026-11-19) |
| `retention-policy.md` | 2026-12-13 (drafted 2026-11-19) |
| `recording-consent.md` | 2026-12-13 (drafted 2026-11-19; revised to notes-only 2026-12-12) |
| `portal-permission-register.md` | 2026-12-13 (dated 2026-12-04) |
| `threat-model.md` §6 | 2026-12-13 (drafted 2026-11-19) |

Read alongside, not signed: `pilot-runbook.md` (the operator's steps),
`wp8-pilot-readiness.md` (the decision ledger) and `docs/product/feature-status.md`
(what is built and what is only planned).

## Phase A now, and what comes later

| | **Phase A — what we ask you to assess** | **Later — not part of this assessment** |
|---|---|---|
| Where it runs | One operator-controlled local machine, local-only. No internet-facing deployment of the application | Remote access, a Cloudflare Tunnel, a virtual machine, a managed platform. None is configured, built or tested |
| Who takes part | Adult supervised volunteers, one at a time. No remote participant access | Remote participants on their own devices; minors (Q5) |
| What they use | Synthetic `SPECIMEN` documents only | Real citizen documents |
| What the application does | Assist-only: RINAVI prepares text, the citizen submits on the official portal | Any portal interaction, extension or adapter |
| What is captured | Notes only (typed or handwritten). **No audio, video or screen recording** | Any recording would need a new decision, a tool, private storage and retention, and its own review |
| Language | English, the language of record | A Hindi comprehension layer (ADR-0006) — planned, not built, not reviewed |

**Never, in phase A:** submission on a citizen's behalf, any portal interaction,
storage of a government-portal password, OTP or CAPTCHA handling, outbound
transfer of user data, or any claim of government affiliation or endorsement.

**On the Cloudflare Tunnel.** Earlier repository documents (ADR-0004, the
runbook, the data map) record a decision to use a Cloudflare Tunnel on the
operator's machine for supervised remote sessions. That is a **decision, not an
implementation**: the tunnel has not been configured, it is not operational, its
architecture has not been finalised, and it is **not part of this assessment**.
It must not be read as a feature, a topology in use, or an existing
configuration. Before any remote access or hosted deployment it needs technical
design, implementation, a security assessment and a separate legal review; Q4(b)
below asks what that review would have to cover.

## Where our own documents disagree — for you to see, not for us to hide

The repository has not yet been reconciled with the phase A scope above. We would
rather you saw each of these than have us choose the reading that looks better.

| # | Where | The disagreement |
|---|---|---|
| D-1 | Host and topology | ADR-0004, `pilot-runbook.md` §2 and gate G3, and `data-map.md` §7 record rung 2 (a Cloudflare Tunnel, remote-supervised sessions, participants on their own devices) as the decided host. The founders have confirmed that the tunnel is not configured, not operational and its architecture is not final, and that it is outside this assessment. Those documents have not been re-cut to say so. This brief governs the scope of this review |
| D-2 | Where a participant sits | The repository does not say how a participant uses a local-only application. `pilot-plan.md` §4 and the runbook were written for remote sessions (an invite issued while the participant is on a call; gate G4 clears only when the invite mode is used from a device that is not the facilitator's, off the network). We have **not** fixed the local arrangement, and we do not assume one here. See R2 |
| D-3 | What "notes only" includes | The operational decision (G9, 2026-12-06) is no audio, video or screen recording; notes typed or handwritten. `recording-consent.md` also offers two optional items, default off: anonymised direct quotes, and screenshots of the app showing a blocker, never a document. `pilot-plan.md` lists support messages and screenshots in its data table. Whether an optional app-only screenshot sits comfortably with "no screen recording" is a question for you (R1) |
| D-4 | The consent file's name | `recording-consent.md` is the notes consent. The filename is historical. Earlier drafts described optional recording; the documents were revised to notes-only on 2026-12-12, and we have not verified every sentence of every draft for a stale phrase |
| D-5 | Language | `pilot-plan.md` §3 says a Hindi layer lands before the first non-English session. It is not built (`feature-status.md`, item 100). Phase A is English only |
| D-6 | Project details | `privacy-notice-draft.md`, `terms-draft.md` and `retention-policy.md` contain placeholders for entity name, address, contact email and grievance-officer details. Counsel advises what is required; founders must supply genuine project details |
| D-7 | Risk/readiness sources | Some underlying risk/readiness text has not caught up with current implementation. `threat-model.md` §6 still has stale wording for 6.4 and 6.8 and does not describe the new scan in 6.7; readiness material also retains outdated parser and G4 assumptions. The current implementation and outstanding checks are set out in this brief; the source documents need separate reconciliation |

## Scope

Assist-only income-certificate assistant: nine domain modules, one service pack,
a Next.js web app — RINAVI prepares, the citizen submits on the official portal.
Synthetic `SPECIMEN` documents only: no real Aadhaar, no portal credentials, no
mobile numbers. Run on one operator-controlled machine, on loopback ports, with
a plaintext database; document blobs support AES-GCM encryption, and the pilot production configuration requires a mounted key file. The key's installation and custody on the intended pilot machine remain to be verified under G5. The local development/compose demo does not set the key. **No
internet-facing deployment, no remote participant access, and no portal access
at all** (every register row is A0). Adult supervised volunteers, one at a time,
and notes only — no audio, video or screen recording (decision G9). English only.
Never: submission, storage of portal passwords, OTP or CAPTCHA handling, portal
calls, outbound transfer of user data, or any claim of government affiliation or
endorsement.

A static, synthetic-only demo of the web UI is also published from `docs/` on
GitHub Pages. It is not the application and is not used in Phase A. Visitor-entered
demo data remains in that visitor's browser and is not sent to the RINAVI backend.
GitHub Pages may receive ordinary request metadata such as IP address, user agent
and path (`data-map.md` §10). No pilot participant data should be entered in the
public demo.

## What we ask you to identify

To the extent feasible within the engagement, for the phase A arrangement above:

- the **Indian legal and regulatory requirements** that apply to it;
- **missing** policies, notices, agreements or documentation;
- the **changes needed** in the existing drafts;
- the **essential conditions** before proceeding;
- **recommended improvements** that are not conditions to proceed;
- the matters you would **defer to a separate, later review**.

Please keep conditions and recommendations apart: a condition stops the pilot, a
recommendation does not.

## Five questions we cannot answer from inside the repository

Q1–Q3 each name the route, so an answer can be checked against the code. Q4–Q5
are about the horizon after this pilot: they say what the next step needs, and
the decision does not wait on them. (The register's §8 puts six further questions
to you on portal terms and naming — not consent scope, so not repeated here.)

**Q1 — Does completing a case require `locker.tracking` as well as `applications.preparation`?**
`POST /applications/drafts/{id}/complete` snapshots draft values and evidence into
`application_cases` + `case_events`. Following the owner's interim decision
(2026-12-05), it now requires both purposes, matching the citizen's "apply again"
path. The question is whether a case snapshot is tracking as well as preparation,
or whether preparation alone should suffice until the case is opened. *If the
single-purpose reading is right:* remove the `locker.tracking` dependency in
`backend/app/modules/applications/routes.py` plus its test.

**Q2 — Does promotion require `documents.processing` as well as `profile.storage`?**
The promote route reads `documents` and writes `profile_values`. Following the
owner's interim decision (2026-12-05), it now requires both purposes. The citizen
normally holds `documents.processing` already, since that is how the document
arrived, but the read of document fields is the point in question. *If the
single-purpose reading is right:* remove the `documents.processing` dependency in
`backend/app/modules/profile/routes.py` plus its test.

**Q3 — Is our erasure coverage acceptable for phase A?**
Deletion is never gated on consent: `DELETE /vault/documents/{id}`,
`DELETE /auth/account`, both draft-erasure routes, and now both per-record and
collection routes for cases and profile values are ungated, so a citizen who
withdraws a purpose can still erase. The web app reaches each consent gate's
collection route without reading withdrawn data. Cases and confirmed values no
longer leave only with the account — see `data-map.md` §4, §8. Is that coverage
acceptable for phase A, and should audit retention have a fixed duration?

**Q4 — What must a processor agreement establish before hosting leaves this machine?** *(future horizon)*
Phase A has no host and no processor, so there is no processing agreement today.
The earlier planning ladder in ADR-0004 records a Cloudflare Tunnel for supervised
remote sessions, followed by a free VM and then a paid or managed platform. **None
is configured, built or tested, and none is part of this assessment.** Do not
assume that every provider automatically has the same legal role. Please assess
whether a proposed provider would be a Data Processor / processor, a separate or
joint Data Fiduciary / controller, or another role under applicable law, based on
its actual service, access, data flows, contractual terms and operating
arrangement. Please also identify what agreement, notice and controls would be
required before it is used. We are not asking you to select a vendor.

**Q4(b) — What further legal, contractual, security and data-protection reviews
would be needed before remote access or a hosted deployment is introduced?** *(future horizon)*
Not an approval of any design: the list of what a future review would have to
cover (for example a processing agreement, a security assessment of an exposed
origin, cross-border transfer, a revised privacy notice and a revised threat
model). A sentence or a list is enough.

**Q5 — What has to be true before a minor's session?** *(future horizon)*
An income certificate may relate to a minor applying for scholarships or other
schemes. `pilot-runbook.md` G11 keeps Phase A adults-only, and no minor will
participate in this phase. Please identify the Indian legal requirements that
would apply before any future minor's session, including whether and when
verifiable parental consent is required, how a parent or guardian should be
verified, what should be recorded, and what must never be recorded. Is keeping
the pilot adults-only until those requirements are assessed and written into the
runbook an adequate position for Phase A?

## Two questions about the arrangement as it now stands

These come from the re-cut, not from the original five. They concern phase A
itself, so unlike Q4–Q5 they are current questions.

**R1 — What does a notes-only session need on paper?**
The operational decision is no recording and typed (or handwritten) notes only;
D-3 and D-4 say where our documents are looser than that. Please assess what
participant-facing privacy, notice and consent documentation the notes-only
arrangement actually requires, and say whether `recording-consent.md` (the notes
consent) should be **amended**, **retained for a possible future activity**, or
**withdrawn from the phase A pack** — and whether the optional anonymised quotes
and app-only screenshots are acceptable as written or should come out.

**R2 — Does the local-only arrangement change anything, and which arrangement
did you assume?**
Local-only operation means no participant reaches the application over a
network. How a participant then uses it (for example in the operator's presence
at the machine) is **not fixed in the repository** (D-2) and we do not
pre-empt it. Please state the arrangement you assumed, and tell us whether any
notice, consent, supervision or security condition depends on it.

## The Hindi text — and a second signature

The pilot's own words are planned in Hindi as a **comprehension layer** over the
English record (ADR-0006): the consent purposes, a summary of the notice, an
explanation of the declaration, the validation messages that block progress, and
the official-channel guidance. The government's quoted text — the form labels and
the declaration itself — stays English, with the Hindi beside it as an
explanation, never as a substitute.

**Status, plainly: the Hindi layer is planned and not implemented, and no Hindi
text exists to review. It has not been legally reviewed. Phase A is English only,
and English is the language of record.** The Hindi layer is not part of the
approval we ask for now and must not be read as implemented or approved.

What we do ask:

- Say whether the **approach** in ADR-0006 raises any concern, and whether a
  **separate Hindi-language legal and comprehension review** should be required
  **before any non-English participant session** is introduced.
- Whether you could read Hindi yourself for that later review or would need a
  Hindi-fluent second reader. This stays a separate question from approving the
  English-only phase A arrangement, and an answer to it is not a condition of the
  phase A decision. We will not put unreviewed translated legal text in front of
  a participant.
- Where the two versions differ, **English governs**, and the notice will say so
  once the Hindi text exists. The Hindi artefacts are added only after they are
  approved; the English pilot does not wait for them.

## Eight Identified Residual Risks for Independent Assessment — Synthetic-Only Phase A

These risks are drawn from `threat-model.md` §6 and the current repository. Please
independently assess each as acceptable, acceptable subject to conditions, or not
acceptable for the synthetic-only Phase A arrangement. The table also identifies
relevant implementation status and outstanding verification.

| # | Risk | Reopens when |
|---|---|---|
| 6.1 | The database is plaintext. Document blobs support AES-GCM; the pilot production configuration requires a mounted key file, but key installation and custody on the intended host remain pending under G5. The local demo does not set the key. | Real documents, storage leaving the operator's machine, a shared/hosted machine, or changed key custody |
| 6.2 | No separate admin barrier against the facilitator, who controls the single operator machine | Any hosted or multi-operator deployment |
| 6.3 | Audit rows are editable and permanent; they contain no document contents and there is no incident-response process yet | Real documents or an incident-response requirement |
| 6.4 | The local Docker backup/restore and key drill passed, and the local wipe rehearsal passed. These are technical rehearsals, not verification on the intended pilot machine. | G6 pilot-host wipe and G7 pilot-host backup/restore (including approved encrypted-drive/key custody) remain pending. Reopens for real documents or a promised restore. |
| 6.5 | No automatic retention sweep; the between-session participant-data wipe is manual and must be verified | Real documents, a missed wipe or retention automation becoming necessary (item 68) |
| 6.6 | Invite-only mode (item 103) is built. Production-config smoke passed on 2026-12-05 and operator command review was completed on 2026-12-06. Actual participant-flow verification remains pending. | G4 still assumes a non-facilitator/off-network device, which does not match the local-only scope. The local participant arrangement remains unfixed (D-2/R2). Any exposure of dev sign-in reopens this risk. |
| 6.7 | New writes redact Aadhaar-shaped values, but pre-#240 stored values may remain. A read-only scanner exists and has not been confirmed run. It reports counts only and makes no changes. | Run `scripts/scan_restricted_values.py` before any pilot. Twelve-digit phone/reference values may false-positive; flagged counts require owner review and a separate remediation decision. Real documents reopen the risk. |
| 6.8 | PDF parsing runs in a child process with a 30-second hard-kill timeout, memory cap and default concurrency limit of 2. The upload request still waits; there is no async queue. | Concurrent users or real documents may require an async worker. Some source risk/readiness text still describes the older parser; see D-7. |

**Outside this review:** any internet-facing deployment, remote participant
access, Cloudflare Tunnel or other hosting; TLS, proxy, WAF; key custody,
rotation and backup; object storage; OCR and real scans; retention automation;
DigiLocker; any extension or portal adapter (A0 → A2, with its own security
review); the Hindi text; any audio, video or screen recording; mobile,
accessibility, localisation; physical or insider coercion. Each reopens the threat
model — rewritten, not amended.

The reviewer's written assessment is evidence for the project owner's WP2 / item
83 decision; it does not itself close item 83 or authorise a pilot. The owner may
record item 83 as closed only after receiving the formal assessment and
establishing that any conditions required before Phase A have been fulfilled and
evidenced. A positive assessment alone does not authorise the pilot: discovery
evidence (item 82), WP8 operations (item 84), WP11 launch readiness (item 85) and
all applicable runbook gates must still be completed and reconciled with the
local-only arrangement. No hosted or remote access, real citizen documents,
portal access, Aadhaar handling or government-affiliation claim is included;
any expansion needs a separate review.

## What we need back

Answer in whatever format suits you. This is the shape we can act on. The written
response is evidence for the project owner's WP2 / item 83 decision; it does not
itself close item 83 or authorise a pilot. The owner must also establish that any
conditions required before Phase A have been fulfilled and that the separate
discovery, operational and launch-readiness gates are complete. An accompanying
Reviewer Answer Sheet is provided as a printable PDF; its Markdown source is
editable. The PDF is not an interactive form. You may annotate it or reply in
prose; it mirrors this list and asks nothing beyond this brief.

1. **You.** Name, capacity (advocate, firm, in-house counsel, DPO), and whether
   you have any current or former relationship with the Delhi Revenue
   Department, an e-District vendor or the portal operator. Whether you could
   review a Hindi layer yourself later, or would need a Hindi-fluent second
   reader (an answer here is not a condition of the phase A decision).
2. **Q1–Q3.** For each: current implementation, the alternative, or a third. A sentence
   of reasoning is enough; a citation is welcome, not required. One question
   from outside the eight documents: the discovery sessions (item 82) took
   interview notes under `recording-consent.md` — may those notes be reused under
   the notes-only form, or does an interview need its own form? Then **R1 and
   R2**, the two arrangement questions above.
   **Q4, Q4(b) and Q5.** A sentence each; they are horizon questions and may
   remain open for the Phase A assessment. Any conditions counsel identifies as
   necessary before Phase A must still be fulfilled before the pilot can proceed.
3. **The eight risks.** For 6.1–6.8: accept, accept with a condition, or
   reject. Where a condition is code, say what it must do, not how.
4. **The portal items.** `portal-permission-register.md` §8 — six items, each a
   yes or no plus a line.
5. **The documents.** For `privacy-notice-draft.md`, `terms-draft.md`,
   `retention-policy.md`, `recording-consent.md`, `portal-permission-register.md`
   and `threat-model.md` §6: sufficient, sufficient with edits, or not
   sufficient — and which sentence. Then the **project details requiring counsel
   guidance and founder confirmation**: entity name, address, contact email,
   grievance-officer details, and whether the retention periods stand as written.
   Counsel advises what is legally required; the founders supply genuine project
   facts. Then the **Hindi** question
   above (whether a separate review is needed before any non-English session),
   and the list under "What we ask you to identify": requirements, missing
   documents, edits, conditions, recommendations, deferrals.
6. **The decision.** The box below, your name, the date, and a reference we can
   quote in `data-map.md` §4 and `wp8-pilot-readiness.md`.

## Decision

The reviewer's written assessment is evidence for the project owner's WP2 / item
83 decision; it does not itself close item 83 or authorise a pilot. The owner may
record item 83 as closed only after receiving the formal assessment and
establishing that any conditions required before Phase A have been fulfilled and
evidenced. A positive assessment alone does not authorise the pilot: discovery
evidence (item 82), WP8 operations (item 84), WP11 launch readiness (item 85) and
all applicable runbook gates must still be completed and reconciled with the
local-only arrangement.

- [ ] **Supportable**
- [ ] **Supportable subject to conditions** — below
- [ ] **Not advisable**

**Conditions:**

**Reasons for the decision:**

The owner records the outcome and any conditions in the appropriate compliance
records. A change that moves a trust boundary reopens `threat-model.md`; it must
be rewritten, not amended.

Reviewer: ______________________  Date: __________  Reference: __________
