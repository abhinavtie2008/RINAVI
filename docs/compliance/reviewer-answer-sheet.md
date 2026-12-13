# Reviewer answer sheet — WP2 legal/privacy review

**To:** the qualified legal/privacy reviewer (not yet engaged) · **From:** the
pilot owner · **Date:** 2026-12-13 · **Against:** `main` @
`efc716bba0b9e58555a5db2182fe185b3c16859d` — the same commit as the brief
(re-stamped with the brief at each re-cut).

**Companion to:** `reviewer-brief.md` (the ask). **Public:** this blank template
only — the completed sheet is returned privately and is not a repository file.
**Status:** fillable capture sheet, draft for the reviewer. Not legal advice.

**Phase A as it now stands — the arrangement you are assessing.** One
operator-controlled local machine, **local-only: no internet-facing deployment and
no remote participant access.** Adult supervised volunteers, one at a time, using
synthetic `SPECIMEN` documents only. Assist-only: no portal interaction, no
submission on a citizen's behalf, no stored portal passwords, no OTP or CAPTCHA
handling, no claim of government affiliation or endorsement. **Notes only — no
audio, video or screen recording.** **English only.** The Cloudflare Tunnel is a
past *decision* only: it is not configured, not operational, its architecture is
not finalised, and it is **not part of this assessment**. The Hindi layer is
planned and not built. Remote access, hosted deployment, real citizen documents,
minors and the Hindi text are later, separate reviews.

This restates the answer sheet in `reviewer-brief.md` §"What we need back" as a
form: one place to see every answer the review needs and to record it. The brief
remains the ask; the eight documents govern. If this sheet and the brief differ,
the brief wins. The brief's "Where our own documents disagree" table (D-1 to D-6)
lists where the repository documents are not yet reconciled with the phase A
scope; read it first.

**How to answer.** Blank means not yet answered; "not answered" is a valid answer
only for the horizon questions Q4, Q4(b) and Q5, and for the Hindi question. Write under each question — a sentence is
enough, and a citation is welcome, not required. For the risks, tick one verdict
per row and write the condition where there is one. For the portal items, answer
yes / no / silent and add the one line. Fill the five values in §5 if you can
settle them; if not, say who must. Sign §6. Return the completed sheet by the
private channel the owner named — do not commit it, open a pull request with it,
or put your name or contact details in this repository. If you would rather reply
in prose, that is fine: this sheet is a convenience, not a requirement.

## At a glance — what the reply has to cover

| # | What | Where |
|---|---|---|
| 1 | Name, capacity, conflicts, Hindi capability | §1 |
| 2 | Q1–Q3: current implementation, the alternative, or a third | §2 |
| 3 | The discovery-session question | §2 |
| 4 | R1 (notes-only paperwork) and R2 (the local-only arrangement) | §2 |
| 5 | Q4, Q4(b) and Q5, a sentence each (horizon) | §2b |
| 6 | The eight risks 6.1–6.8: accept / condition / reject | §3 |
| 7 | The six portal items: yes or no plus a line | §4 |
| 8 | Six documents: sufficient / edits / not sufficient | §5 |
| 9 | The Hindi layer: whether a separate review is needed before non-English sessions | §5 |
| 10 | The five values only you can settle | §5 |
| 11 | What you would identify: requirements, gaps, edits, conditions, recommendations, deferrals | §5 |
| 12 | The decision, name, date, reference | §6 |

The owner treats a reply that covers items 1–12 plus the decision box as closing
item 83, except that the horizon questions (Q4, Q4(b), Q5) and the Hindi
question may be left open. This sheet does not itself close item 83.

## 1. Reviewer

| Field | Answer |
|---|---|
| Name | |
| Capacity — advocate, firm, in-house counsel, DPO, other | |
| Current or former relationship with the Delhi Revenue Department, an e-District vendor or the portal operator? | |
| Could you review a Hindi layer yourself, later? (not a condition of the phase A decision) | yes / no |
| If no, the Hindi-fluent second reader (name or role) | |

## 2. Q1–Q3 and the discovery-session question

Each question names the route, so your answer can be checked against the code.
Strike the reading that does not hold; add a third if neither does.

### Q1 — Does completing a case require `locker.tracking` as well as `applications.preparation`?

`POST /applications/drafts/{id}/complete` snapshots draft values and evidence into
`application_cases` + `case_events`. Following the owner's interim decision
(2026-12-05), it now requires both `applications.preparation` and
`locker.tracking`, matching the citizen's "apply again" path
(`POST /locker/cases/{id}/apply-again`). The question is whether that stricter
reading is right.

- **Current implementation:** both purposes; a case snapshot is tracking as well
  as preparation.
- **The single-purpose reading:** preparation alone is enough until the citizen
  opens the case.
- **If the single-purpose reading is right:** remove the `locker.tracking`
  dependency in `backend/app/modules/applications/routes.py` and its test.

**Your answer:** ☐ both (current) ☐ preparation alone ☐ a third (below)

**Reasoning, and any condition:**

> 

### Q2 — Does promotion require `documents.processing` as well as `profile.storage`?

The promote route reads `documents` and writes `profile_values`. Following the
owner's interim decision (2026-12-05), it now requires both `profile.storage`
and `documents.processing`. The citizen normally holds `documents.processing`
already, because that is how the document arrived, but the read of document
fields is the point in question.

- **Current implementation:** both purposes; promotion reads document fields
  and writes profile values.
- **The single-purpose reading:** promotion is a profile write, so
  `profile.storage` alone is enough.
- **If the single-purpose reading is right:** remove the
  `documents.processing` dependency in `backend/app/modules/profile/routes.py`
  and its test.

**Your answer:** ☐ both (current) ☐ profile storage alone ☐ a third (below)

**Reasoning, and any condition:**

> 

### Q3 — Is our erasure coverage acceptable for phase A?

Deletion is never gated on consent: `DELETE /vault/documents/{id}`,
`DELETE /auth/account`, both draft-erasure routes, and now the case and profile
routes (`DELETE /locker/cases/{id}`, `DELETE /locker/cases`,
`DELETE /profile/values/{id}`, `DELETE /profile/values`) are ungated. A citizen
who withdraws a purpose can still erase, and the web app reaches each consent
gate's collection route without reading withdrawn data. Cases and confirmed
values are no longer only removed with the account — `data-map.md` §4, §8.

- **Our reading:** coverage is now adequate for phase A: per-record and
  collection erasure exist, each with tests, and only redacted audit rows remain.
- **The other reading:** erasure must also cover every store in one operation
  before the pilot.
- **If the other reading holds:** extend account deletion or add a single
  "erase everything" route, and decide audit retention at the same time.

**Your answer:** ☐ acceptable for synthetic ☐ must close before the pilot ☐ a third (below)

**Reasoning, and any condition:**

> 

### The discovery-session question — one question from outside the eight documents

Discovery sessions (item 82) took interview notes under `recording-consent.md`. May
they reuse the form unchanged, or does an interview need its own form? The answer
changes one line, not the study.

**Your answer:** ☐ reuse unchanged ☐ an interview needs its own form ☐ other (below)

**Reasoning:**

> 

### R1 — What does a notes-only session need on paper?

The operational decision is **no audio, video or screen recording; notes typed or
handwritten only** (decision G9, 2026-12-06). Our documents are looser than that:
`recording-consent.md` is the notes consent but its filename is historical, it
also offers optional anonymised quotes and optional screenshots of the app
showing a blocker (never a document), and `pilot-plan.md` lists support
screenshots in its data table. Earlier drafts described optional recording; they
were revised to notes-only on 2026-12-12 and a stale phrase may remain (brief,
D-3 and D-4).

What participant-facing privacy, notice and consent documentation does the
notes-only arrangement actually require?

**`recording-consent.md` should be:** ☐ amended ☐ retained for a possible future activity ☐ withdrawn from the phase A pack ☐ other (below)

**Optional anonymised quotes:** ☐ acceptable as written ☐ edit ☐ remove

**Optional app-only screenshots:** ☐ acceptable as written ☐ edit ☐ remove

**Reasoning, required documents, and any condition:**

> 

### R2 — Does the local-only arrangement change anything, and which arrangement did you assume?

Local-only operation means no participant reaches the application over a network.
How a participant then uses it (for example in the operator's presence at the
machine) is **not fixed in the repository** and we do not pre-empt it (brief,
D-2); `pilot-plan.md` and the runbook were written for remote sessions.

**The arrangement you assumed:**

> 

**Does any notice, consent, supervision or security condition depend on it?**

> 

## 2b. Q4–Q5 — horizon questions

A sentence each is enough. They say what the next step needs, and the decision
does not wait on them: a reply that leaves them open still closes item 83.

### Q4 — What must a processor agreement establish before hosting leaves this machine?

Phase A has no host and no processor, so there is no processing agreement today.
The decided ladder (ADR-0004) is a Cloudflare Tunnel for supervised remote
sessions, then a free VM, then a paid or managed platform. **None of those is
configured, built or tested, and none is part of this assessment**; the tunnel in
particular is a decision only. Each rung would make an infrastructure provider a
processor, and `data-map.md` §1 says a processor is recorded before it is used.
We are not asking you to pick a vendor; we are asking for the test a processor
agreement must pass — where data sits, who can reach it, how deletion and breach
notice work, what the provider may do with metadata.

**Your answer (a sentence is enough):**

> 

### Q4(b) — What further legal, contractual, security and data-protection reviews would be needed before remote access or a hosted deployment is introduced?

Not an approval of any design: the list of what a future review would have to
cover (for example a processing agreement, a security assessment of an exposed
origin, cross-border transfer, a revised privacy notice and a revised threat
model).

**Your answer (a sentence or a list is enough):**

> 

### Q5 — What has to be true before a minor's session?

An income certificate is used for scholarships and other schemes where the
applicant is often a minor, and the DPDP Act requires verifiable parental consent
for a child's personal data. `pilot-runbook.md` G11 keeps the pilot adults-only
and participants are told so. What must be true before a minor's session may run
at all — who verifies the parent, what is recorded, what may never be recorded?
Is "adults only until you answer, with the gate written into the runbook" an
acceptable position for the synthetic phase?

**Your answer (a sentence is enough):**

> 

## 3. The eight risks — synthetic only

From `threat-model.md` §6. Each is accepted *because* every document is fake, and
each names what reopens it. Tick one verdict per row; write the condition where
there is one, saying what the code must do, not how.

| # | Risk | Reopens when | Verdict (accept / condition / reject) | Condition |
|---|---|---|---|---|
| 6.1 | The database is plaintext and the blob key sits on the same host; the blobs themselves are AES-GCM (item 101) | First real document, or storage leaves the founder's machine | | |
| 6.2 | No admin barrier against the facilitator | Any hosted or multi-operator deployment | | |
| 6.3 | Audit rows editable and permanent | Real documents, or an incident-response requirement | | |
| 6.4 | No backup, so deletion is also loss | Any real document, or a promised restore | | |
| 6.5 | No automatic retention or session sweep; the between-session wipe is manual (`scripts/wipe_session.py`) | Real documents (item 68) | | |
| 6.6 | Dev sign-in creates accounts for any email | Any environment where a participant can reach it. The pilot runs invite-only instead (D10, item 103), and no session starts before that mode exists | | |
| 6.7 | An Aadhaar line is still recognised, though the value is stored as `[REDACTED]` | Real documents (item 35 residual) | | |
| 6.8 | Parsing inside the upload request (thread-offloaded), single worker | Concurrent users, or a job queue with a worker-level timeout | | |

## 4. The six portal items

`portal-permission-register.md` §8 — six items, each a yes or no plus a line.
Item 1 asks per portal: answer R-01 and R-02 separately.

| # | Item | Answer (yes / no / silent) | One line |
|---|---|---|---|
| 1 | **Terms of use, per portal.** Is automated access addressed at all; is an assistant that prepares text for the citizen permitted, prohibited or silent; do the terms bind a third-party tool rather than the citizen? | R-01:  R-02: | |
| 2 | **Naming and affiliation.** The pack names the Revenue Department and links the portal; the README and privacy notice disclaim affiliation. Are the disclaimers sufficient for the way the portal is named, and is no logo or mark used (none is)? | | |
| 3 | **Quoting guidance.** `official_channel_steps` paraphrases the official process. Is quoting process steps acceptable, as opposed to copying substantive form text or instructions verbatim? | | |
| 4 | **Mobile-number registration.** The portal requires a mobile number; RINAVI does not collect one and must not without a recorded purpose and an entry in the register. Is the no-collection position confirmed? | | |
| 5 | **Recording a portal reference number.** The citizen types it; RINAVI stores it as case data under `locker.tracking`. Is that coverage confirmed? | | |
| 6 | **A2 preconditions.** No guided-fill extension is built. If one is proposed, the register must be approved first (item 87) and the extension needs its own security review (Manifest V3, restricted permissions, no remote code). Is that the precondition? | | |

## 5. The documents, the Hindi layer, and the five values

**The six documents** — sufficient, sufficient with edits, or not sufficient, in
one sentence each; say which sentence. The brief's eight-document scope also
includes `pilot-plan.md` and `data-map.md`, read as context for what you are
approving; they are not separately signed here.

| Document | Verdict | The sentence, or the edit |
|---|---|---|
| `privacy-notice-draft.md` | | |
| `terms-draft.md` | | |
| `retention-policy.md` | | |
| `recording-consent.md` | | |
| `portal-permission-register.md` | | |
| `threat-model.md` §6 | | |

**The Hindi comprehension layer** (ADR-0006) — **planned, not implemented.**
No Hindi text exists to review and none has been legally reviewed. **Phase A is
English only, and English is the language of record.** The design is: the consent
purposes, a summary of the notice, an explanation of the declaration, the
validation messages that block progress, and the official-channel guidance, in
Hindi as a comprehension layer; the government's quoted text — the form labels
and the declaration itself — stays English, with the Hindi beside it as an
explanation, never as a substitute. English governs where the two differ. The
Hindi artefacts are added only after approval; the English pilot does not wait
for them. **This question is separate from approving the English-only phase A
arrangement and is not a condition of that decision.**

**Does the approach in ADR-0006 raise any concern?** ☐ no ☐ yes (below)

**Is a separate Hindi-language legal and comprehension review needed before any
non-English participant session?** ☐ yes ☐ no ☐ depends (below)

**What that review should cover, and who should sign the Hindi text:**
☐ the reviewer above ☐ a Hindi-fluent second reader (named in §1) ☐ other (below)

> 

**The five values only you can settle.** These clear the bracketed placeholders in
`privacy-notice-draft.md`, `terms-draft.md` and `retention-policy.md`. The address
includes the city, which also fills the courts' city in the terms.

| Value | Answer |
|---|---|
| Entity name | |
| Address, including the city | |
| Contact email | |
| Grievance officer — name | |
| Grievance officer — email | |
| Retention periods stand as written? | yes / no — edits below |

**Retention edits, if any:**

> 

**What you would identify** — to the extent feasible within the engagement, for
the phase A arrangement above. Keep conditions (which stop the pilot) apart from
recommendations (which do not).

| | Your answer |
|---|---|
| Indian legal and regulatory requirements that apply | |
| Missing policies, notices, agreements or documentation | |
| Changes needed in the existing drafts | |
| Essential conditions before proceeding | |
| Recommended improvements that are not conditions | |
| Matters to defer to a separate, later review | |

## 6. The decision

**Sign-off means** the owner may treat item 83 as closing for phase A, and the
pilot may run as `pilot-plan.md` describes, **under the local-only scope above**.
It brings no host, no tunnel or other remote access, no hosted deployment, no
real documents, no portal access, no Aadhaar handling, no claim of government
approval or faster processing. **A positive assessment does not authorise hosted
deployment, remote access or the use of real citizen documents.** The owner
records item 83's closure in `wp8-pilot-readiness.md`; this sheet does not.

Equivalent wording is fine: *supportable*, *supportable subject to conditions*,
*not advisable*.

- [ ] **Approved** for phase A (synthetic, local-only) as described
- [ ] **Approved with conditions** — below
- [ ] **Declined**

**Conditions:**

> 

**Your reasons for the decision, whichever box you tick:**

> 

Answers and conditions are recorded in `data-map.md` §4 and
`wp8-pilot-readiness.md`; a change that moves a trust boundary reopens
`threat-model.md` — rewritten, not amended.

**Reviewer:** ______________________  **Date:** __________  **Reference:** __________

## Outside this review — no answer needed

Any internet-facing deployment, remote participant access, Cloudflare Tunnel or
other hosting; TLS, proxy and WAF; key custody, rotation and backup; object
storage; OCR and real scans; retention automation; DigiLocker; any extension or
portal adapter (A0 → A2, with its own security review); the Hindi text; any audio,
video or screen recording; mobile, accessibility and localisation; physical or
insider coercion. Each reopens the threat model.

---

*The ask is `reviewer-brief.md`; the scope, questions and accepted risks are in the
eight documents it names. This sheet asks nothing the brief does not, and
changes no decision.*
