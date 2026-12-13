# Reviewer brief — WP2 legal/privacy review

**To:** the qualified legal/privacy reviewer (not yet engaged) ·
**From:** the pilot owner · **Date:** 2026-12-13 · **Against:** `main` @
`efc716bba0b9e58555a5db2182fe185b3c16859d` (re-stamped at each re-cut; the exact
commit is in "Review baseline" below)
**Amended:** 2026-11-24 — the Hindi comprehension layer added to the review scope (ADR-0006).
**Amended:** 2026-11-25 — an answer sheet added before the decision box: what a reply has to cover.
**Amended:** 2026-12-04 — that answer sheet is also a fillable file, `reviewer-answer-sheet.md`; the brief remains the ask and the file adds no question. Re-checked against `main` @ `9318fe0` for the answer-sheet re-stamp; the questions are unchanged.
**Amended:** 2026-12-13 — re-cut for phase A as it now stands: **local-only, no internet-facing deployment and no remote participant access; notes only, no recording; English only.** The Cloudflare Tunnel is a future possibility, not part of this assessment, and the Hindi layer is planned, not built. Two arrangement questions (R1, R2), a future-access question (Q4(b)) and a "what we ask you to identify" list were added; Q1–Q5, the eight risks, the six portal items and the decision box are unchanged in substance. Nothing in this brief declares item 83 closed.

The reviewer's identity and engagement terms are held privately, not in this
repository; the note in `docs/compliance/README.md` records what is public and
what is not.

**The ask:** approve, approve with conditions, or decline the **phase A synthetic
pilot as it now stands** — local-only, English-only, notes-only, synthetic
documents — described by the eight documents in this folder. They describe the
system; this page states what we need you to decide. Not legal advice.

We are **not** asking you to approve the wider RINAVI ecosystem, any hosted or
remote arrangement, the Hindi layer, or anything involving real citizen
documents. Those are separate, later reviews (see "Phase A now, and what comes
later").

## Review baseline

| | |
|---|---|
| Review preparation date | 13 December 2026 |
| Repository | `github.com/abhinavtie2008/RINAVI`, branch `main` |
| Exact commit this brief was checked against | `efc716bba0b9e58555a5db2182fe185b3c16859d` |
| Earlier baselines | This brief and the answer sheet previously named `7e4b87e` and `9318fe0`, which did not match each other. Both now name the commit above. |
| Not in the baseline | Any pull request still open on that date. Where a document says a thing is built, it is built at this commit. |

The eight documents, and the date each was last changed in the repository at
that commit. Each document also carries its own older "date / against `main` @"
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
| D-6 | Unfilled values | `privacy-notice-draft.md`, `terms-draft.md` and `retention-policy.md` carry bracketed placeholders for the entity name, address, contact email and grievance officer. Nothing has been filled in on your behalf |

## Scope

Assist-only income-certificate assistant: nine domain modules, one service pack,
a Next.js web app — RINAVI prepares, the citizen submits on the official portal.
Synthetic `SPECIMEN` documents only: no real Aadhaar, no portal credentials, no
mobile numbers. Run on one operator-controlled machine, on loopback ports, with
an unencrypted database and AES-GCM-encrypted document files. **No
internet-facing deployment, no remote participant access, and no portal access
at all** (every register row is A0). Adult supervised volunteers, one at a time,
and notes only — no audio, video or screen recording (decision G9). English only.
Never: submission, storage of portal passwords, OTP or CAPTCHA handling, portal
calls, outbound transfer of user data, or any claim of government affiliation or
endorsement.

A static, synthetic-only demo of the web UI is also published from `docs/` on
GitHub Pages. It is not the application and not part of a pilot session; it
stores nothing outside the visitor's own browser (`data-map.md` §10).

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
The decided ladder (ADR-0004, D1) is a Cloudflare Tunnel for supervised remote
sessions, then a free VM, then a paid or managed platform; **none of those is
configured, built or tested, and none is part of this assessment.** Each rung
would make an infrastructure provider a processor, and `data-map.md` §1 says a
processor is recorded before it is used. We are not asking you to pick a vendor.
We are asking for the test: the questions a processor agreement must answer —
where data sits, who can reach it, how deletion and breach notice work, what the
provider may do with metadata — so that the choice at a later rung is defensible
against the same standard you apply here.

**Q4(b) — What further legal, contractual, security and data-protection reviews
would be needed before remote access or a hosted deployment is introduced?** *(future horizon)*
Not an approval of any design: the list of what a future review would have to
cover (for example a processing agreement, a security assessment of an exposed
origin, cross-border transfer, a revised privacy notice and a revised threat
model). A sentence or a list is enough.

**Q5 — What has to be true before a minor's session?** *(future horizon)*
An income certificate is used for scholarships and other schemes where the
applicant is often a minor, so the first real-data day may bring a child's
document, and the DPDP Act requires verifiable parental consent for a child's
personal data. `pilot-runbook.md` G11 keeps the pilot adults-only and participants
are told so. What must be true before a minor's session may run at all — who
verifies the parent, what is recorded, what may never be recorded — and is
"adults only until you answer, with the gate written into the runbook" an
acceptable position for the synthetic phase?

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

## Risks we ask you to see accepted — synthetic only

From `threat-model.md` §6; each is accepted *because* every document is fake, and
each names what reopens it.

| # | Risk | Reopens when |
|---|---|---|
| 6.1 | The database is plaintext and the blob key sits on the same host; the blobs themselves are AES-GCM (item 101) | First real document, or storage leaves the founder's machine |
| 6.2 | No admin barrier against the facilitator | Any hosted or multi-operator deployment |
| 6.3 | Audit rows editable and permanent | Real documents, or an incident-response requirement |
| 6.4 | No backup, so deletion is also loss | Any real document, or a promised restore |
| 6.5 | No automatic retention or session sweep; the between-session wipe is manual | Real documents (item 68) |
| 6.6 | Dev sign-in creates accounts for any email | Any environment where a participant can reach it. The pilot runs invite-only instead (D10, item 103), and no session starts before that mode exists |
| 6.7 | An Aadhaar line is still recognised, though the value is stored as `[REDACTED]` | Real documents (item 35 residual) |
| 6.8 | Parsing inside the upload request (thread-offloaded), single worker | Concurrent users, or a job queue with a worker-level timeout |

**Outside this review:** any internet-facing deployment, remote participant
access, Cloudflare Tunnel or other hosting; TLS, proxy, WAF; key custody,
rotation and backup; object storage; OCR and real scans; retention automation;
DigiLocker; any extension or portal adapter (A0 → A2, with its own security
review); the Hindi text; any audio, video or screen recording; mobile,
accessibility, localisation; physical or insider coercion. Each reopens the threat
model — rewritten, not amended.

**Sign-off means** the owner may treat item 83 as closing for phase A and the
pilot may run as `pilot-plan.md` describes, **under the local-only scope in this
brief**. It brings no host, no tunnel or other remote access, no hosted
deployment, no real documents, no portal access, no Aadhaar handling, no claim of
government approval or faster processing. **A positive assessment does not
authorise hosted deployment, remote access or the use of real citizen documents**;
each of those needs its own review. The owner records item 83's closure in
`wp8-pilot-readiness.md`; this brief does not.

## What we need back

Answer in whatever format suits you. This is the shape we can act on, and a
reply that covers 1–6 plus the box below is what the owner will treat as closing
item 83. One page is enough, though the extra items in 2 and 5 take a little
more. A fillable copy is `reviewer-answer-sheet.md` — use it, or reply in prose;
it mirrors this list and asks nothing beyond it.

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
   **Q4, Q4(b) and Q5.** A sentence each; they are horizon questions, and a reply
   that leaves them open still closes item 83.
3. **The eight risks.** For 6.1–6.8: accept, accept with a condition, or
   reject. Where a condition is code, say what it must do, not how.
4. **The portal items.** `portal-permission-register.md` §8 — six items, each a
   yes or no plus a line.
5. **The documents.** For `privacy-notice-draft.md`, `terms-draft.md`,
   `retention-policy.md`, `recording-consent.md`, `portal-permission-register.md`
   and `threat-model.md` §6: sufficient, sufficient with edits, or not
   sufficient — and which sentence. Then the five values only you can settle:
   entity name, address, contact email, grievance officer (name and email), and
   whether the retention periods stand as written. Then the **Hindi** question
   above (whether a separate review is needed before any non-English session),
   and the list under "What we ask you to identify": requirements, missing
   documents, edits, conditions, recommendations, deferrals.
6. **The decision.** The box below, your name, the date, and a reference we can
   quote in `data-map.md` §4 and `wp8-pilot-readiness.md`.

## Decision

Equivalent wording is fine: *supportable*, *supportable subject to conditions*,
*not advisable*.

- [ ] Approved for phase A (synthetic, local-only) as described
- [ ] Approved with conditions — below
- [ ] Declined

Answers to Q1–Q5 and any conditions are recorded in `data-map.md` §4 and
`wp8-pilot-readiness.md`; a change that moves a trust boundary reopens the threat
model. Please give your reasons, whichever box you tick.

Reviewer: ______________________  Date: __________  Reference: __________
