# Reviewer brief — WP2 legal/privacy review

**To:** the qualified legal/privacy reviewer (not yet engaged) ·
**From:** the pilot owner · **Date:** 2026-11-23 · **Against:** `main` @ `7e4b87e` (re-stamped at each re-cut; this cut follows the item-101 merge, which corrected the baselines and the test counts across the eight artefacts)
**Amended:** 2026-11-24 — the Hindi comprehension layer added to the review scope (ADR-0006).
**Amended:** 2026-11-25 — an answer sheet added before the decision box: what a reply has to cover.
**Amended:** 2026-12-04 — that answer sheet is also a fillable file, `reviewer-answer-sheet.md`; the brief remains the ask and the file adds no question. Re-checked against `main` @ `9318fe0` for the answer-sheet re-stamp; the questions are unchanged.

The reviewer's identity and engagement terms are held privately, not in this
repository; the note in `docs/compliance/README.md` records what is public and
what is not.

**The ask:** approve, approve with conditions, or decline the **phase A synthetic
pilot** described by the eight documents in this folder, plus the Hindi comprehension text below. They describe the system;
this page states what we need you to decide. Not legal advice.

**Scope.** Assist-only income-certificate assistant: nine domain modules, one
service pack, a Next.js web app — RINAVI prepares, the citizen submits on the official
portal. Synthetic `SPECIMEN` documents only: no real Aadhaar, no portal
credentials, no mobile numbers. The operator's machine, loopback ports today, an
unencrypted database with encrypted document files. The host is decided —
rung 2 of the ladder, a Cloudflare Tunnel on that machine for supervised remote
sessions — and **not yet provisioned**, so nothing is reachable from the internet
until the readiness gate clears (ADR-0004).
**No portal access at all** (every register row is A0). Adult supervised
volunteers, one at a time, and notes only — no audio, video or screen recording
(decision G9). Never: submission,
OTP or CAPTCHA handling, portal calls, outbound transfer of user data, or any claim
of government affiliation. A static, synthetic-only demo of the web UI is also
published from `docs/` on GitHub Pages; it stores nothing outside the visitor's own
browser (`data-map.md` §10).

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

**Q4 — What must a processor agreement establish before hosting leaves this machine?**
The pilot has no provisioned host yet. D1 fixes a ladder: a Cloudflare Tunnel for
supervised remote sessions, then a free VM, then a paid or managed platform.
Rung 2 is the decided one (2026-12-05): the operator's machine plus a Cloudflare
Tunnel, brought up only when the readiness gate clears. Every rung after the
first puts a third party in the path of participant traffic; `data-map.md` §1
says a processor is recorded before it is used, and no processing agreement
exists today. We are not asking you to pick a vendor. We are asking for
the test: the questions a processor agreement must answer — where data sits, who
can reach it, how deletion and breach notice work, what the provider may do with
metadata — so that the choice at rung 4 is defensible against the same standard
you apply here.

**Q5 — What has to be true before a minor's session?**
An income certificate is used for scholarships and other schemes where the
applicant is often a minor, so the first real-data day may bring a child's
document, and the DPDP Act requires verifiable parental consent for a child's
personal data. `pilot-runbook.md` G11 keeps the pilot adults-only and participants
are told so. What must be true before a minor's session may run at all — who
verifies the parent, what is recorded, what may never be recorded — and is
"adults only until you answer, with the gate written into the runbook" an
acceptable position for the synthetic phase?

## The Hindi text — and a second signature

The pilot's own words are being prepared in Hindi as a **comprehension layer**
over the English record (ADR-0006): the consent purposes, a summary of the
notice, an explanation of the declaration, the validation messages that block
progress, and the official-channel guidance. The government's quoted text — the
form labels and the declaration itself — stays English, with the Hindi beside it
as an explanation, never as a substitute.

Two consequences for this review:

- The Hindi summary and the declaration explanation are **in scope** alongside
  the eight documents, so the engagement needs a **Hindi-fluent reviewer** — the
  same person if qualified, or a second reader. We will not put unreviewed
  translated legal text in front of a participant.
- Where the two versions differ, **English governs**, and the notice will say so
  once the Hindi text exists. The Hindi artefacts are added only after you
  approve them; the English pilot does not wait for them.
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

**Outside this review:** hosting, TLS, proxy, WAF; key custody, rotation and
backup; object storage; OCR and real scans; retention automation; DigiLocker; any extension or
portal adapter (A0 → A2, with its own security review); mobile, accessibility,
localisation; physical or insider coercion. Each reopens the threat model —
rewritten, not amended.

**Sign-off means** item 83 closes and the pilot may run as `pilot-plan.md`
describes. It brings no host, no real documents, no portal access, no Aadhaar
handling, no claim of government approval or faster processing.

## What we need back

Answer in whatever format suits you. This is the shape we can act on, and a
reply that covers 1–6 plus the box below closes item 83. One page is enough. A
fillable copy is `reviewer-answer-sheet.md` — use it, or reply in prose; it
mirrors this list and adds no question.

1. **You.** Name, capacity (advocate, firm, in-house counsel, DPO), and whether
   you have any current or former relationship with the Delhi Revenue
   Department, an e-District vendor or the portal operator. Whether you can
   review the Hindi layer yourself, or need a Hindi-fluent second reader.
2. **Q1–Q3.** For each: current implementation, the alternative, or a third. A sentence
   of reasoning is enough; a citation is welcome, not required. One question
   from outside the eight documents: the discovery sessions (item 82) took
   interview notes under `recording-consent.md` — may those notes be reused under
   the notes-only form, or does an interview need its own form?
   **Q4–Q5.** A sentence each; they are horizon questions, and a reply that
   leaves them open still closes item 83.
3. **The eight risks.** For 6.1–6.8: accept, accept with a condition, or
   reject. Where a condition is code, say what it must do, not how.
4. **The portal items.** `portal-permission-register.md` §8 — six items, each a
   yes or no plus a line.
5. **The documents.** For `privacy-notice-draft.md`, `terms-draft.md`,
   `retention-policy.md`, `recording-consent.md`, `portal-permission-register.md`
   and `threat-model.md` §6: sufficient, sufficient with edits, or not
   sufficient — and which sentence. Then the five values only you can settle:
   entity name, address, contact email, grievance officer (name and email), and
   whether the retention periods stand as written.
6. **The decision.** The box below, your name, the date, and a reference we can
   quote in `data-map.md` §4 and `wp8-pilot-readiness.md`.

## Decision

- [ ] Approved for phase A (synthetic) as described
- [ ] Approved with conditions — below
- [ ] Declined

Answers to Q1–Q5 and any conditions are recorded in `data-map.md` §4 and
`wp8-pilot-readiness.md`; a change that moves a trust boundary reopens the threat
model.

Reviewer: ______________________  Date: __________  Reference: __________
