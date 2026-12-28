# Pilot plan — phase A (synthetic, controlled)

**Status:** draft for the WP2 legal/privacy review. **Date:** 2026-11-18, against `main` @ `fee4e9f`. **Amended:** 2026-11-25 — blob encryption (item 101, PR #110) changes §2 and the §11 gate, against `main` @ `f541019`. **Amended:** 2026-12-06 — G8 support model, G9 no-recording decision, account deletion and G7 key/backup custody recorded in §12. **Amended:** 2026-12-28 — §8 incident records follow owner decisions OPS-07 and OPS-08.
**Authority:** `docs/compliance/wp8-pilot-readiness.md` stays authoritative for compliance decisions; this file records *how the first pilot runs*. Neither is legal advice.

## 1. What this pilot is

A supervised usability and trust study: **10–20 real people** work through the
Delhi income-certificate flow in RINAVI over **2–3 weeks**, using a scripted
persona and **SPECIMEN documents**. It is not a service launch, and no real
citizen document, real Aadhaar number or portal credential is accepted.

The participants are real; the paperwork is not. That is a deliberate limit, not
an oversight — see §2.

## 2. Why the pilot is synthetic (the constraint that decides it)

Three facts in the current build force this shape:

1. A draft cannot be completed without **three evidence groups** (identity,
   residence and income). The residence group accepts `residence` and
   `identity` documents — an Aadhaar line carries the address, and extraction
   classifies such a document as identity — so the flow links the identity
   document there as well. Profile values can only be created by promoting a
   document.
2. Images are parked as `needs_attention` because **OCR is not implemented**, so
   only PDF/TXT can become evidence — and most people photograph their proofs.
3. Storage is **encrypted document files over a plaintext database**, there is
   **no retention scheduler**, and `/auth/export` returns only the account and
   consent records. Those are accepted only for synthetic data, by recorded
   decision (items 52, 54, 65).

Real documents therefore require the full WP2 gate, the key carried by backup
and wipe, retention, complete export and probably OCR. Until then the pilot rehearses the
product; it does not process anyone's actual application.

## 3. Cohort

| Field | Decision |
|---|---|
| Size | 10–20 participants |
| Duration | 2–3 weeks, sessions of 25–30 minutes |
| Channels | Personal network; an NGO, community group or college; WhatsApp groups and social media |
| Mix to aim for | Self-applied vs agent-assisted; comfort with English; urban and semi-urban |
| Language | English is the language of record; a Hindi comprehension layer (ADR-0006) lands before the first non-English session, and the script must say which one is in use |
| Exclusion | Anyone who wants to process a real application during the pilot |

Recruitment material must not promise approval, faster processing or government
affiliation, and must state that the session uses fake documents.

## 4. Session format

1. **Interview first (10 min), demo second.** Ask about the participant's last
   income-certificate attempt before showing the product, so answers are not
   anchored by the demo.
2. **Consent** (see `recording-consent.md`): notes, optional screenshots, support
   messages.
3. **Walkthrough (10–15 min)** with the participant driving, not the facilitator:
   home → sign-in (invite-only pilot mode, D10: the facilitator issues one
   single-use invite, described as a local prototype) → the three
   consents → vault upload of the two SPECIMEN PDFs → profile promotion and
   confirmation → service catalogue → draft, evidence links, declaration →
   export, pointing at the **"NOT a submission"** line.
4. **Close (5 min):** where would this help, where would it fail, what would you
   not trust it with, would you use it again, would you pay, what would you pay
   for.

Facilitator does not click for the participant. If they stall, note the stall
before helping — the stall is the finding.

## 5. What participants handle

- Two **SPECIMEN — SYNTHETIC** PDFs supplied by RINAVI (income and identity),
  generated for the pilot; a clearly fake 12-digit Aadhaar number may appear on
  the identity specimen and must never be a real one.
- No email of their own. The single-use invite creates a synthetic pilot
  identity (`pilot+<label>@rinavi.test`); the participant never types an address.

They must not upload, type or dictate a real name, address, income or Aadhaar
number. If a participant brings a real document, the session stops (see §8).

## 6. Data collected, and not collected

| Collected | Why | Where |
|---|---|---|
| Account email | Sign-in and session | Application database |
| Passkey credential, if enrolled | Authentication | Application database |
| In-app synthetic data (documents, fields, profile, drafts) | The product under test | Database + vault volume |
| Consent records | Proof of purpose-scoped consent | Application database |
| Audit events | Security and support | Application database |
| Support messages/screenshots | Reproduce a blocker | Outside the system, pilot folder |
| Interview notes; optional screenshots | Findings and quotes | Outside the system, pilot folder |

**Not collected:** real documents, real Aadhaar numbers, portal credentials,
OTP codes, CAPTCHA solutions, location, contact lists, analytics or advertising
identifiers. No third-party analytics or error-reporting SDK is installed.

## 7. Success measures

| Measure | Definition | Target |
|---|---|---|
| Unaided completion | Participant reaches the export screen with no facilitator input | ≥ 70% of sessions |
| Time on task | Minutes from sign-in to export, stopwatch, recorded per session | Compared against a manual baseline: time to gather and fill the same packet by hand, measured once with a staff dry run |
| Trust | Answers to "would you use this for your own application?" and "would you pay?" | Qualitative; ≥ half positive |
| Blocker list | Every stall, misread label and abandoned step, with the screen | Ranked, not counted |

The export screen these first two measures depend on is `/account` (item 102,
D7 2026-11-24): *Download account record and permissions* saves
`rinavi-account-export.json` — the account and its permission history, and the
screen says in the same breath that documents and profile values are not in it.
Record once, per session, whether the participant reached the button unaided.

A session that ends in a blocker is a valid result. Do not coach a participant
through a step to make a measure look better; record the stall.

## 8. Stop conditions

- **A real document is offered:** stop, do not upload, delete anything already
  uploaded for that participant at their request, and record it as an incident
  in the private incident log kept outside GitHub (no participant details or
  personal data in the record).
- **Portal credentials, OTP or CAPTCHA are mentioned:** refuse, explain the
  Assist-only boundary, and record the request as product feedback.
- **The participant withdraws consent:** stop writing, delete their notes on
  request, and end the session.

**Incident records (OPS-07 and OPS-08).** Actual incident records go in the one
private incident log, never in `docs/evaluation/` or anywhere else in this
repository. No public record holds participant details or personal data. Where
public reporting is necessary, only a strictly anonymised and approved summary
may be published; who approves it is not yet specified. Significant incidents
should receive independent review where practical. No second reviewer is
currently appointed, so handling is owner-only. The procedure is in
`pilot-runbook.md` §8 and the decisions are in the
[owner decision record](../operations/phase-a-owner-decisions.md).

## 9. Roles

| Role | Responsibility |
|---|---|
| Facilitator (owner) | Runs sessions, holds the pilot folder, deletes media on schedule |
| Grievance contact | Named in the privacy notice; currently the same person |
| Reviewer | The qualified adviser engaged for WP2 (not yet engaged) |

## 10. What this pilot does not prove

Extraction accuracy on real scans, real minutes saved on the official portal,
real conversion or willingness to pay at scale, and anything about portal
behaviour. Those need the real-documents gate.

## 11. Reopen trigger — promoting to a real pilot

This plan is superseded when **all** of the following hold:

1. The narrow review in this folder has been signed off and any required product
   changes have landed.
2. The full WP2 review (DPDP scope) is complete for real documents.
3. Key custody and backup for the encrypted blobs (item 101 merged as
   `f541019`), retention sweeps, the complete
   export (item 65) and a host with TLS have landed (checklist items 64, 68,
   58, 97, 98). The account export screen (item 102) is no longer on this
   list: it exists at `/account`.
4. The localisation decision is recorded (ADR-0006: a Hindi comprehension layer
   over an English record); the OCR decision is still owed, because most real
   proofs arrive as photographs.

Until then, any real-document request is out of scope and is handled by §8.

## 12. Decisions for the review

- ~~Recording tool and where recordings live (local disk vs an encrypted
  volume).~~ **Decided 2026-12-06 (G9):** nothing is recorded. No audio, video or
  screen capture; notes are typed or handwritten in the private pilot folder,
  outside the repository.
- ~~Whether a support channel outside the app is acceptable, and on what
  device.~~ **Decided 2026-12-06 (G8):** the owner answers a private support
  mailbox, asynchronously, next working day, Monday–Friday 10:00–18:00 IST. It
  is a plain mail client on the owner's own device, there is no second person,
  and no support is given during a session. Address and hours: `pilot-runbook.md`
  §7.
- ~~Whether participants may keep the account after the pilot or it is deleted
  at the end.~~ **Decided 2026-12-06:** deleted at the end of every session under
  `pilot-runbook.md` §5, so no live account survives the pilot. The only data
  that may remain are the audit rows, including a copy inside the G7 backup set,
  until that set is rotated or destroyed at close-out. The participant is told
  this at the start, before consent.
- ~~Key and backup custody (G7).~~ **Decided 2026-12-06:** the host keeps its key
  file; the owner holds a second copy on a full-volume-encrypted removable
  drive, separate from the machine. One backup set (database dump, vault archive
  and key copy) is written to that drive only between sessions, after the wipe;
  the previous set is deleted only after the new restore verifies; every set and
  the second key copy are destroyed at close-out. No cloud, email or repository
  copy. `pilot-runbook.md` §11 is the procedure. The mechanics were rehearsed
  locally at rung 1 on 2026-12-06 (dump + vault + key, document bytes matched);
  the host run with the approved drive is still pending.
