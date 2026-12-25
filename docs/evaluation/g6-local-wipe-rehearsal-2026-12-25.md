# G6 local-only session-wipe rehearsal (sandbox)

**Date:** 2026-12-25. **Gate:** G6 stays **PENDING**.

This is a technical rehearsal of the deletion lifecycle for a disposable
synthetic participant. It is **not** an authorised participant session, **not**
the operator-machine rehearsal, and **not** G6 clearance or legal approval. It
extends `session-wipe-drill.md` (2026-12-06), whose "does not cover" list named
profile values, cases, case events and a failed purge with its retry. The
selected Phase A arrangement is local-only; nothing here is internet-reachable,
and no tunnel, remote access or hosted component was used.

## Where it ran

A throwaway stack in an Anthropic cloud coding sandbox (Linux), not the
operator's machine and not Docker. Docker Hub is blocked in that sandbox, so no
container image could be pulled; the container path was **not** exercised and is
not claimed.

| Component | Version / setting |
|---|---|
| Backend | this repository at `main` 8f6c89f, run natively with uvicorn, one worker, bound to `127.0.0.1` |
| Python | 3.14.6 (backend venv from `requirements-dev.lock`) |
| Database | PostgreSQL 16.15, throwaway database, migrated with `alembic upgrade head` |
| Sign-in | the real pilot-invite path (`scripts/pilot_invite.py issue`, then `POST /auth/pilot-invite/consume`); dev sign-in off |
| Blob storage | encrypted, with a key file generated for the run (AES-GCM, as configured for the pilot) |
| Browser | Chrome for Testing 158.0.8127.88, headless, with a dedicated profile directory |
| Web UI | **not run**; deletion went through `DELETE /api/v1/auth/account`, the endpoint the Account screen calls |

## Synthetic data

Two disposable participants, labels `G6A` (wiped) and `G6B` (isolation check).
Each had, created through the HTTP API:

- four consent grants (`documents.processing`, `profile.storage`,
  `applications.preparation`, `locker.tracking`);
- two SPECIMEN text documents, an income document and an identity document;
- nine extracted fields and six confirmed profile values;
- a completed Delhi income-certificate case (status `submitted`, two case
  events) and one further draft;
- a consumed invite and a second, unconsumed replacement invite for the label.

All text is marked "SPECIMEN - SYNTHETIC DATA". The only live service requires
an identity proof, and the classifier produces `identity` only from an
Aadhaar-shaped field, so the identity document carries the placeholder
`0000 0000 0000`. Real Aadhaar numbers never start with 0, so it is not a valid
number. No real person, credential, OTP or portal was involved. Blob files were
ciphertext: a search of the vault for the text "SPECIMEN" found no file.

## Results

### Before the wipe (participant `G6A`)

| Item | Count |
|---|---:|
| users / sessions / credentials | 1 / 1 / 0 |
| pilot_invites (consumed + unconsumed) | 2 |
| consent_records | 4 |
| documents / extracted_fields | 2 / 9 |
| profile_values | 6 |
| application_drafts / application_cases / case_events | 2 / 1 / 2 |
| audit events naming the user as actor | 25 |
| vault blobs | 2 |

`scripts/verify_wipe.py --user <uuid> --label G6A` exited **1** and named every
surviving row and both blobs (negative control). `GET /auth/export` returned 200
with 930 bytes, saved to a scratch folder standing in for the pilot folder. Its
top-level keys are `consent_records` and `user`.

### Failed purge, then retry (live stack)

A storage fault was forced on a real blob with `chattr +i`, so the operating
system refused the unlink. This is a simulated fault, not a disk failure.

| Check | Result |
|---|---|
| `DELETE /auth/account`, attempt 1 | **503** `Account data could not be erased; try again` |
| Rows after attempt 1 | every table count unchanged; only one blob was removed (2 to 1) |
| Session after attempt 1 | still valid (`GET /auth/me` 200) |
| `account.deleted` audit rows | **0**; none written for a failed purge |
| `scripts/wipe_session.py --user` | exit **1**, nothing changed |
| `verify_wipe.py` | exit **1**, `verdict: INCOMPLETE`, one blob named |

The rows and the surviving blob disagreed, as `retention-policy.md` §3 says they
may. The vault directory was not touched by hand. The cause was then removed
(`chattr -i`) and the deletion retried once, per runbook §5 step 1.

### After the retry

| Check | Result |
|---|---|
| `DELETE /auth/account`, attempt 2 | **204** |
| Rows | every table above is **0**, including profile values, drafts, cases, case events and **both** invites |
| Storage directory | gone (`blobs: 0`) |
| `verify_wipe.py` | exit **0**; `blobs: 0`; `audit: severed=30 referencing_user=0`; `verdict: clean` |
| Audit rows | `identity.signed_in` and `account.deleted` survive with `actor_user_id` NULL; none still names the user as actor; exactly one `account.deleted` |
| Old session cookie | `GET /auth/me` **401**; `GET /vault/documents/<id>/content` **401** |
| `wipe_session.py` re-run | exit 0, removed nothing, wrote no second `account.deleted` |

The two surviving audit rows still carry the deleted user's UUID in
`resource_id`, as in the 2026-12-06 drill. Only the actor link is severed.

### Isolation (participant `G6B`)

After both the failed attempt and the successful wipe of `G6A`, `G6B`'s row and
blob counts were identical to the pre-wipe snapshot. Its session returned 200;
it still listed 2 documents, 6 profile values, 2 drafts and 1 case, and its
document content read back with the synthetic text.

### Host-side cleanup (sandbox stand-ins)

| Step | Result |
|---|---|
| Dedicated Chrome profile | headless Chrome loaded the local health URL with its own profile directory (145 files), exited, and no process was left using it; the directory was then removed |
| Exported JSON | deleted from the scratch folder |
| Scratch pilot folder | removed (verified absent) |

The browser did not hold a participant session, because the web UI was not run.
Chrome's one other network attempt, a background Google component fetch, was
blocked by the sandbox proxy and is unrelated to RINAVI.

## Defect found and fixed

`scripts/wipe_session.py` caught only `WipeVerificationError`. A storage
failure, which is the runbook's retry case, ended in a raw Python traceback
(`PermissionError`, with the participant's storage path). It now prints
`wipe failed: storage error (<class>)` with the next step and exits 1, naming
the error class only. The deletion behaviour is unchanged.

Regression tests added in `backend/tests/integration/test_wipe.py`:

- a purge that dies part-way keeps every row and writes no `account.deleted`;
- a retry then removes the rest, writes exactly one `account.deleted`, and the
  independent verifier reports clean (and not clean after the failure);
- a failed purge for one participant leaves another untouched;
- the command reports a storage failure without a traceback or a path.

Each was shown to fail against a deliberately broken wipe (a swallowed purge
error; the deletion record written before the purge), and the last against the
old script. The full backend suite passed on SQLite (751 tests). The wipe, verify
and deletion tests also passed on PostgreSQL 16 before the command test was added;
that test uses no database.

## Not covered

- **The operator's own machine.** Chrome there, the real profile location and
  the real pilot folder are untested. Runbook §5 steps 3 to 5 must still be
  done on that machine.
- **The Docker Compose path** (`scripts/pilot_drill.py`). Images could not be
  pulled; the 2026-12-06 Docker result is the only container evidence.
- **The web UI.** The Account screen's delete button was not clicked.
- **A real storage fault.** The fault was simulated. The "second failure stops
  the pilot" rule was read, not exercised.
- Backups, OS caches and copies outside the vault; passkey credentials
  (`credentials` was 0); data volume (a few kilobytes).
- Owner decision R2 (how a participant physically uses the operator's
  machine) and every legal and operational gate.

## Remaining G6 work

1. Repeat this rehearsal on the operator-controlled machine with the web UI.
2. Do runbook §5 steps 3 to 5 there with the real Chrome profile: delete the
   exported JSON, close the browser, remove the dedicated profile, and clear
   the pilot folder.
3. Record the operator's run with the same counts and the verifier's
   `verdict: clean` line, or a Docker rerun on a machine that can pull images.
4. Owner decisions that this report does not make.
