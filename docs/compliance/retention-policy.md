# Retention policy — draft

**Status:** draft for the WP2 legal/privacy review. **Date:** 2026-11-19,
against `main` @ `fee4e9f`. **Amended:** 2026-11-25 — blob encryption (item 101,
PR #110) and key deletion at close-out, against `main` @ `f541019`;
2026-11-26 — the between-session wipe is account deletion, against `main` @
`7c1cc01` (#126); 2026-12-05 — case and profile erasure (2A), against `main` @
`a58d582`.
**Companion to:** `data-map.md` (where the data is), `privacy-notice-draft.md`
(what participants are told). Not legal advice.

## 1. Principle

Keep personal data only while it serves the purpose it was collected for, and
delete it when the citizen says so. In V1 that principle is met by **immediate,
hard deletion on request**, not by a background schedule. There is no soft
delete, no tombstone and no "deleted" flag. A document delete erases the file
first and commits the row deletion afterwards; the two stores are not one
transaction. A failed unlink returns 503 and keeps both, so the citizen can
retry; a crash between the unlink and the commit can leave a row whose file is
gone, which the API reports as `content_unavailable`.

This is deliberately the simplest thing that is honest. The consequence is that
there is also **no automatic expiry** for anything the citizen does not
explicitly delete, and no scheduled sweep: `scripts/run_retention.py` clears dead
sessions, unused invites and orphaned blobs, but a person has to run it. Those
gaps are listed in §5 with their owners.

## 2. Retention by store

| Store | What it holds | Retention | How it ends |
|---|---|---|---|
| `users` | Email, display name | Until account deletion | `DELETE /auth/account` deletes the row |
| `sessions` | Session token hash, expiry | 7 days from issue (`session_ttl_hours = 168`); 4 hours for a session created from a pilot invite (`pilot_session_ttl_hours`) | Rejected after `expires_at`; sign-out sets `revoked_at`; rows removed with the account, or earlier by `scripts/run_retention.py` (or the narrower `scripts/sweep_sessions.py`) |
| `pilot_invites` (pilot only) | Session label, invite token hash, expiry, consumed/revoked timestamps, synthetic user link | 15 minutes; removed with the synthetic user's account, including an unconsumed invite for the same label | Rejected after expiry, use or revocation; explicit delete by label plus cascade with the user; an unused expired or revoked invite is also removed by `scripts/run_retention.py`; table removed at pilot close-out |
| `credentials` | Passkey public key, sign counter | Until account deletion | Cascade with the user |
| `consent_records` | Purpose, policy version, granted/withdrawn timestamps | Until account deletion | Cascade with the user; withdrawal sets `withdrawn_at` and keeps the row as proof |
| `documents` | Filename, type, size, status, classification | Until the document or the account is deleted | `DELETE /vault/documents/{id}`; cascade with the user |
| document blob | The uploaded bytes, as AES-GCM ciphertext while a key is configured | Same as its `documents` row | File removed **before** the row; a failed unlink returns 503 and keeps both, so the citizen can retry. A file left with no row (a crash between unlink and commit, a failed purge) is removed by `scripts/run_retention.py` after a grace period |
| `extracted_fields` | Field values read from a document | Same as the document | Cascade on document delete |
| `profile_values` | Name, address, income, date of birth, gender, father's name | Until the value or the account is deleted | Cascade with the user; `DELETE /profile/values/{id}` hard-deletes a value in any status, and `DELETE /profile/values` erases every value; neither is consent-gated. `POST /profile/values/{id}/reject` remains for non-confirmed values |
| `application_drafts` | Draft values, evidence links, declaration flag | Until the draft or the account is deleted | `DELETE /applications/drafts/{id}`, or `DELETE /applications/drafts` for all of them; both are ungated, so they also work after `applications.preparation` is withdrawn; cascade with the user |
| `application_cases` | Packet snapshot and text, reference numbers, outcome notes | Until the case or the account is deleted | `DELETE /locker/cases/{id}` or `DELETE /locker/cases` for all; both are ungated; cascade with the user |
| `case_events` | Case timeline entries | Same as the case | Cascade on case delete (single, collection or account deletion) |
| `audit_events` | Action, resource id, redacted details | Kept as the security record; no expiry | Survives account deletion; `actor_user_id` becomes NULL |
| rate-limit counters | IP and session keys | Minutes (sliding window) | In-process memory; lost on restart |
| logs | Request lines and errors | Host-dependent, undefined | Decided with hosting |
| pilot folder (notes, screenshots) | Interview material | 90 days after the session, or at pilot close if sooner | Manual deletion by the facilitator, recorded in the folder index |
| pilot backup set (G7, once drilled) | Database dump, vault archive and key copy; no live participant account, audit rows only | One verified set plus the previous set only until the new restore passes; all destroyed at close-out | Encrypted removable drive, owner-only, disconnected when not in use; `pilot-runbook.md` §11 |

## 3. Deletion mechanics

**Case deletion.** `DELETE /locker/cases/{id}` hard-deletes one owned
case; `DELETE /locker/cases` erases every case the signed-in citizen owns and
returns how many were removed in the audit event. Both are idempotent and
carry no consent dependency; the single route answers a missing or foreign id
with the same 204, so it cannot be used to probe for someone else's case.
`case_events`
cascade from the case. The transaction commits as a unit: if it fails, nothing
is deleted and the citizen can retry. The audit event (`locker.case_deleted`,
`locker.cases_deleted`) keeps the service slug or a count, never the packet,
the reference number or the outcome notes.

**Profile value deletion.** `DELETE /profile/values/{id}` hard-deletes one
owned value in any status, including `confirmed`, and `DELETE
/profile/values` erases every value the user holds. Both are idempotent and
ungated; the single route answers a missing or foreign id with the same 204.
The value, its source link and its correction history are removed;
the source document is untouched. The audit event (`profile.value_deleted`,
`profile.values_deleted`) keeps only the field key or a count, never the
value. A failed commit keeps the value, so retrying is safe.

**Exports and backups.** A deleted record is absent from any later export;
this does not reach into a file the citizen already downloaded. The pilot has
no backup until G7 passes. Once it does, a set is taken only after the
between-session wipe, when no participant account is live, so a restore cannot
bring a deleted account back. The set still carries the audit rows that survive
deletion; rotation and close-out destruction bound those, rather than a
selective edit inside the dump. The set is destroyed at close-out
(`pilot-runbook.md` §11).

**Document deletion.** The route reads the row, erases the blob, then deletes
the row. If the erase fails, the request returns 503 and nothing is deleted —
retrying is the recovery path. Profile values sourced from that document stay,
marked stale, because the citizen may have corrected them by hand.

**Account deletion.** The route purges `<storage_dir>/<user_id>/` first and
returns 503 if that fails, then deletes the user row. Every table with a
`user_id` or `document_id` foreign key cascades or is deleted explicitly:
sessions, pilot invites (including an unconsumed invite for the same label),
credentials, consent records, documents, extracted fields, profile values,
drafts, cases and case events. The response also clears the session cookie, and an `account.deleted`
audit event is written.

**What survives an account deletion, and why.** Only `audit_events`, with the
actor link severed, plus a copy of those audit rows inside a G7 backup set until
that set is rotated or destroyed. Its `details` never contains document content, field values
or PII — only classification, content type, size, purpose, method, field key,
service slug, the pilot session label and counts — and
resource identifiers are UUIDs that no longer resolve to a row. This is a
deliberate choice: without it there is no evidence of how the system was used,
and no way to investigate an incident.

**Bulk deletion outside the app.** If the facilitator must wipe everything — for
example at the end of the pilot — the sequence is: stop the app, delete the
vault directory, **delete the key file** (or unset
`RINAVI_STORAGE_ENCRYPTION_KEY` if the key came from the environment), drop and
recreate the database, then destroy the G7 backup set and the second key copy on
the removable drive.
Deleting the database is the only way to clear audit rows, and deleting the key
is what makes any ciphertext left behind unreadable: ciphertext whose key
survives is not erased. There is a script for the bulk part: `scripts/wipe_session.py --all`
empties the storage root and every user-scoped row, and writes one
`account.deleted` per account (§3). It does not delete the key file or
clear audit rows, so those two steps stay manual, in the order above
(runbook §6, step 3).

**The between-session wipe (pilot).** The wipe between participants is account
deletion, not a second retention rule: `DELETE /auth/account` — runbook §5, step
1 — plus the directory, export-file and browser-profile checks a person can see.
Three consequences follow from §2, and they are written here because the wipe
script is built against them:

- **Cases go with the session.** `application_cases` and `case_events` cascade
  with the account, and can also be erased one at a time or all at once while
  signed in. Nothing writes a case after its session closes.
- **Audit rows stay, severed and redacted.** `account.deleted` and
  `consent.withdrawn` survive with `actor_user_id` NULL and `details` that never
  held content (see above). They are what ties a wipe to a session label; the
  runbook's wipe line carries the code, the time and the 204/503.
- **A withdrawn consent does not outlive its account.** While the account
  exists, withdrawal keeps the row with `withdrawn_at` as proof (§2). The wipe
  deletes that row with the account; what remains is the redacted audit event
  and, if the participant took one, their own export.

## 4. Sessions and revocation

- Session TTL is 7 days. An expired session is rejected on read, so it cannot
  authenticate anyone after `expires_at`.
- Sign-out revokes the row and clears the cookie.
- Expired and revoked rows stay until the account is deleted or an operator runs
  `scripts/sweep_sessions.py`, which deletes exactly those rows (not live
  sessions, accounts or audit events) and prints the counts; `--dry-run` counts
  without deleting. Each row is a SHA-256 hash and two timestamps, so the
  volume is small; the privacy exposure is minimal, but the rows are still
  personal data linked to a user id.
- `scripts/scan_restricted_values.py` is a read-only check, not a deletion: it
  counts stored values shaped like an Aadhaar number (twelve digits) per table
  and column, prints no value, and exits 1 if it flags any. Run it before a
  pilot, once, on a database that existed before #240; it changes nothing, and
  what to do with a hit is the owner's decision (`data-map.md` §3.3).
- `scripts/run_retention.py` is the one command for the whole pass: the same
  session sweep, plus pilot invites that were never used and are expired or
  revoked, plus orphaned blobs (a file under the storage directory with no
  `documents` row, older than a grace period of 60 minutes by default and never
  under 5, because an upload writes its file before its row commits). It
  prints a count for each step, `--dry-run` reports the same numbers and
  deletes nothing, and it is safe to run twice. It never deletes a document
  row whose file is missing (it counts them), a used invite (it goes with its
  account), a live session, or a file that is not `<user uuid>/<document
  uuid>.bin`. It is still run by an operator or a scheduler (cron, a systemd
  timer); nothing in the app starts it.
- How long audit rows are kept is a separate policy decision. The runner never
  touches them unless `--audit-older-than-days N` is given; that option is
  there for the day the owner sets a period, leaves one
  `retention.audit_pruned` event (count and cutoff only) behind, and also
  obeys `--dry-run`. Nothing is scheduled with it today.

## 5. Gaps, owners and reopen triggers

| Gap | Consequence | Owner |
|---|---|---|
| Retention is a command, not a schedule (`scripts/run_retention.py`; the between-session wipe is manual) | Dead sessions, unused invites and orphaned blobs are removed when an operator or a scheduler runs it, not by the app; audit rows stay until the owner sets a period | Item 68 (readiness ledger item 6) |
| A failed delete keeps file and row together | Nothing is orphaned, but nothing is reclaimed either, until someone retries | Accepted; documented behaviour, 503 + retry |
| No bulk delete for a subset of cases or profile values | Per-record deletion exists, and each collection route clears all of them; clearing a subset means repeating the per-record request | 2A; accepted for the pilot |
| The wipe script keeps key material and audit rows | Close-out still needs runbook §6 step 3 done manually, in order | Pilot operations (runbook §6) |
| Audit rows never expire | Grows without bound; must not become a shadow profile | Item 68 when real documents are in scope |
| Log retention undefined | Depends on the host chosen | Decide with hosting (item 58) |
| Backup is manual and only covers clean points | A mid-session disk failure loses that session; between sessions the last clean set restores | G7; accepted for synthetic only |
| The second key copy and backup set share one drive | Losing the drive loses the only restore copy; theft while unlocked exposes the key and data together. Synthetic only; separate them for real documents | G5/G7, `pilot-runbook.md` §11 |

None of these is acceptable once real documents are accepted. All of them are
acceptable for fake documents on one laptop, provided participants are told —
which the privacy notice does, in §7 and §9.

## 6. Pilot close-out

At the end of phase A:

1. Tell every participant the deletion date, in writing, before it happens.
2. Delete every pilot account through the app (so blobs and cascades run the
   tested path).
3. Delete the vault directory, delete the storage key file or unset
   `RINAVI_STORAGE_ENCRYPTION_KEY` (so leftover ciphertext cannot be read), drop
   the database, recreate it empty, then destroy the G7 backup set and the
   second key copy on the removable drive.
4. Delete the pilot folder (notes, screenshots) and confirm the backup drive is
   empty; record both deletions in `docs/evaluation/` **without personal data**.
5. Record the completion date in the pilot log.

Step 3 is the only way to remove audit rows and the backup copy, and step 4 is
outside the system entirely — which is why the notes consent form
states the same date.

## 7. Review

Review this policy when any of the following changes: hosting, key custody or
rotation, OCR, async workers, export completeness, the second service pack, or
the first real document. Each of those adds a store or a processor, and each must
land with its retention answer, not after it.
