# Session notes consent — draft

**Status:** draft for the WP2 legal/privacy review. **Date:** 2026-11-19;
revised 2026-12-12 to match decision G9 (2026-12-06): **no audio, video or
screen recording**. The filename is historical — this is the notes consent.
Amended 2026-12-28: §7 now names the private incident log (owner decision
OPS-07).
Separate from the product consent purposes: this covers the **research notes**,
not the app's use of data. Not legal advice.

**Why it is separate.** A participant can use the prototype and refuse to have
notes taken; the pilot still works. Bundling the two would make the notes feel
mandatory, and the interview is more useful when it is not.

## 1. What is written down, and what is not

| Item | Offered | Default |
|---|---|---|
| Handwritten or typed notes | Always offered | On, unless the participant declines |
| Direct quotes in a write-up, anonymised | Optional | Off |
| Screenshots of a blocker (the app only, never a document) | Optional | Off |

**Nothing is recorded.** Decision G9 (2026-12-06) rules out audio, video and
screen recording for every session. There is no recorder in the room and the
form below has no box for one.

Never written down: anything the participant types into a real government site,
any real document, any password, OTP or CAPTCHA, and any part of the session the
participant asks to pause.

## 2. What the notes are for

Only two things: understanding where the product fails, and writing an internal
findings note. Not marketing, not a public testimonial, not training data, not
shared with any third party. If a quote is used in an internal write-up it is
attributed as "participant 4", never by name, and only if the participant ticked
that box.

## 3. Where they live and for how long

- Kept in the pilot folder on the facilitator's machine, outside the RINAVI
  system, not uploaded anywhere.
- Deleted **90 days after the session**, or at pilot close if that is sooner.
- The deletion date is written on the session record so it can be checked.
- An anonymised quote or a findings line may be kept after the notes are
  deleted, because it contains no personal data.

## 4. Withdrawal

The participant can withdraw at any time — during the session, or afterwards by
email — and the notes about them are deleted within **[7] days**, with the
deletion confirmed in writing. Withdrawal does not affect their participation,
and no reason is needed. Withdrawal after a finding has been written up removes
any quote; the anonymised finding itself stays, because it no longer identifies
anyone.

## 5. Consent form

> **RINAVI pilot — session notes**
>
> Participant: ______________________  Session date: ____________
> Facilitator: ______________________  Participant code: P___
>
> I have read, or had read to me, the section above. I understand that:
>
> - taking part in the pilot does not depend on saying yes to any of this;
> - I can withdraw at any time, and the notes about me will be deleted
>   within 7 days;
> - notes are kept for 90 days at most, on one machine, and are not shared;
> - no audio, video or screen recording is made.
>
> Please tick what you agree to:
>
> - [ ] Notes taken during the session
> - [ ] Anonymised quotes in internal write-ups
> - [ ] Screenshots of the app when something breaks
>
> Signature (or verbal consent, recorded by the facilitator):
> ______________________________________  Date: ____________
>
> Facilitator confirms the choices above were read back to the participant:
> ______________________________________  Date: ____________
>
> Deletion due by: ____________  Deleted on: ____________

Two copies: one to the participant, one in the pilot folder. If consent is
given verbally, the facilitator reads the form aloud, records the answer in the
session note, and writes down only what was ticked.

## 6. Facilitator script

Read this before the session, after the product consent:

> "This part is separate from the app. I'd like to take notes so I can remember
> exactly where things went wrong. You can say no to any of it and still take
> part. You can also ask me to stop writing, or to delete the notes afterwards —
> just email me. The notes stay on this laptop and are deleted within 90 days.
> Is that okay? Which parts are you comfortable with?"

There is no recording to offer and no audio-only fallback: G9 closed that.

If the answer is no to everything:

> "That's completely fine — I'll just watch and won't write anything down. Let's
> start."

Do not persuade and do not re-ask.

## 7. If something sensitive is seen by accident

Stop the session. If a real document, a real Aadhaar number or a portal screen
was captured in a screenshot, delete it in front of the participant and record
the incident in the private incident log kept outside GitHub
(`pilot-runbook.md` §8) **without personal data**, and tell them what was
deleted. This mirrors the stop conditions in `pilot-plan.md` §8.

## 8. Open decisions for the review

- Whether the 90-day period should match the pilot close-out date exactly, so
  there is one deletion event rather than two.
- Who holds the pilot folder if the facilitator is unavailable — a named second
  person should, before the first session.
