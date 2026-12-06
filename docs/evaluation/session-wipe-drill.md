# Session wipe drill (G6)

**Date:** 2026-12-06. **Target:** local rung 1, Docker throwaway environment.
**Gate:** G6 stays **PENDING** for the host rehearsal.

This is the script-and-verifier half of G6. It proves that one synthetic pilot
account, its blobs, its sessions and its invites can be removed and read back
clean. It does not prove the host-level checks in runbook §5 (browser profile,
exported download, external pilot folder) or the host itself.

## What was created

- PostgreSQL 16 and the backend image `rinavi-backend:g7` (Python 3.14-slim),
  one API worker, on a private Docker network.
- One synthetic pilot session, label **P06**, created through the real invite
  path: `scripts/pilot_invite.py issue --label P06`, then
  `POST /auth/pilot-invite/consume`. No dev sign-in.
- Two consent grants: `documents.processing` and `applications.preparation`.
- One text document and one Delhi income-certificate draft.
- Two invites for P06: the consumed one and a second **unconsumed** one, to
  test the label-only deletion path.

## Procedure

1. Stop the API. No writes after this point.
2. Run the independent verifier **before** the wipe:

   ```text
   scripts/verify_wipe.py --user <uuid> --label P06
   ```

   It exited **1** and named the surviving rows and blob, as expected.
3. Run the wipe:

   ```text
   scripts/wipe_session.py --user <uuid>
   ```

   It exited **0** and printed `wipe: ok`.
4. Run the same verifier again:

   ```text
   scripts/verify_wipe.py --user <uuid> --label P06
   ```

   It exited **0**, with every count at zero and no blobs.

   Its final line, which the preflight reads as the verdict, was:

   ```text
   verdict: clean
   ```
5. Restart the API and replay the pre-wipe session cookie against
   `GET /auth/me`: **401**.
6. Query the audit rows directly:

   ```sql
   select action, actor_user_id is null
   from audit_events where resource_id = '<uuid>';
   ```

   `identity.signed_in` and `account.deleted` survived with
   `actor_user_id = NULL`; no audit row still referenced the user.

## Result

**PASS for the local rehearsal.**

| Check | Before | After |
|---|---:|---:|
| `users` | 1 | 0 |
| `sessions` | 1 | 0 |
| `pilot_invites` | 2 | 0 |
| `consent_records` | 2 | 0 |
| `documents` | 1 | 0 |
| `application_drafts` | 1 | 0 |
| vault blobs | 1 | 0 |
| `audit_events` referencing the user | 5 | 0 |

The wipe removed: `case_events=0 application_cases=0 application_drafts=1
profile_values=0 extracted_fields=0 documents=1 consent_records=2 sessions=1
credentials=0 pilot_invites=2 users=1` and `blobs: removed=1 remaining=0`.

After the wipe, the verifier printed `verdict: clean`; `account.deleted` was
present once with a null actor, and `SESSION_AFTER_WIPE=401`. The measured wipe
took **2,236 ms** for this tiny dataset; that is not a pilot-volume claim.

## Findings

1. **The verifier is not vacuous.** Run before the wipe, it exited 1 and named
   the surviving user, session, invites, consents, document, draft and blob.
   That negative control is the reason the clean exit afterward means
   something.
2. **Both invite states are removed.** The consumed invite is linked to the
   user; the second unconsumed invite is linked only to label P06. Both were
   gone, so a wipe cannot leave a fresh way back in.
3. **Audit rows survive severed.** `identity.signed_in` and `account.deleted`
   remained with `actor_user_id = NULL`; `audit: severed=8
   referencing_user=0`. That is the intended evidence, not a failure.
4. **The old session does not survive.** Replaying the cookie after the wipe
   returned 401 from a freshly started API.
5. **Profile and case paths were not exercised.** The account had no
   `profile_values`, `application_cases` or `case_events` before the wipe, so
   the verifier's zeros for them are weaker than its document/draft/invite
   counts. The host drill should seed at least one profile value and one case,
   or record that it did not.
6. **The script does not touch the browser profile, exported download or the
   external pilot folder.** Those are manual steps 3-5 in runbook §5 and remain
   for the host rehearsal.

## What this does not cover

- The pilot host, rung 2, the Cloudflare Tunnel or a non-facilitator device.
- Browser profile/storage deletion, the exported JSON download and the external
  pilot folder.
- Host-level copies outside `RINAVI_STORAGE_DIR`, OS caches, backups, or a
  second machine.
- Credentials/passkeys, object storage, multiple participants, or realistic
  data volume.
- A failed purge and its retry path; this run succeeded first time.

**G6 status:** script and verifier proven at rung 1; gate **PENDING** for the
host rehearsal and the manual host-level checks.
