# Pilot operations runbook

**Status:** draft v1, 2026-11-24, against `main` @ `71b5023`. Item 84's operating
plan. Not approved for a first session yet — see the gate table in §3.

This is the document an operator follows. It does not restate the policy, and
where it and a policy document disagree, the policy wins:

| Question | Authority |
|---|---|
| Who takes part, what happens in the 25–30 minutes, what success means | `pilot-plan.md` §3–§8 |
| What is stored, where, and which purpose gates it | `data-map.md` |
| How long anything is kept, and what survives deletion | `retention-policy.md` |
| What a participant is told and what they sign | `privacy-notice-draft.md`, `terms-draft.md`, `recording-consent.md` |
| Which portals are in scope and at what access level | `portal-permission-register.md` (all A0) |
| What is accepted and what reopens it | `wp8-pilot-readiness.md` |
| What evidence WP1 owes and how it is gathered | `../discovery/` (item 82) |

## 1. Roles

| Role | Who | Decides |
|---|---|---|
| Facilitator / operator | The owner, every session | Pause or stop a session; whether the next session runs |
| Support | The owner (Abhinav Sharma), asynchronously between sessions | Nothing during a session; triages between sessions |
| Engineering | YooExE | Fixes, the wipe script, the backup drill |
| Compliance owner | The owner, with the qualified reviewer for item 83 | Whether a change reopens the legal gate |

There is no second person for this pilot. Support is the owner, asynchronously
between sessions, so the promise is a next-working-day first response, never an
in-session answer. The channel, private address and hours are in §7.

## 2. Topology, and the sign-in mode that decides the gate

D1 fixed the shape: **remote-supervised sessions, participants on their own
devices**, hosting moving along the ladder in ADR-0004 — rung 2 is a Cloudflare
Tunnel for pilot sessions, rung 3 a VM behind a reverse proxy, and nothing
internet-reachable until item 83 clears.

The walkthrough (`pilot-plan.md` §4.3) signs the participant in with the **dev
sign-in**, and that forces the environment: `dev_signin_enabled` is refused
outside `development` (`core/config.py::_reject_unsafe_production`). In
development the production posture is off — dev sign-in is live, `/docs` and
`/openapi.json` are registered, and the cookie-secure and https-WebAuthn checks
are skipped. A tunnel changes reachability, not posture: it publishes the
origin, so the gate has to be something other than a longer cable.

**D10, decided 2026-11-25: a pilot sign-in mode (option B).** Three candidates
were on the table:

| Candidate | What it defended | Why it is not the answer |
|---|---|---|
| Edge gate — Cloudflare Access (one-time PIN or allow-list) | The public, in front of the tunnel | Gates *access*, not *identity*: the app behind it still signs in any email typed into it, so two participants can still land on one account — and the posture behind the gate is still development mode |
| Edge gate without a domain — basic auth over a quick tunnel | The same, for free, in an hour | A shared credential with no audit trail, and browser auth dialogs fail inside the in-app browsers participants open links from |
| **Pilot sign-in mode — chosen** | Both, inside the app | Two days of code (#103), because the mode has to exist before the first session |

Cloudflare stays as transport (rung 2): TLS, DDoS, the ephemeral hostname. It is
not the gate, so G4 no longer asks for one in front of the tunnel.

**What the mode is.** `RINAVI_ENVIRONMENT=production` with the guards on —
`cookie_secure`, https `webauthn_origin` with a matching `webauthn_rp_id`, no `/docs`, no `/openapi.json` —
`dev_signin_enabled=false`, and `pilot_invites_enabled=true`. With that flag on,
the only way in is a single-use invite the facilitator issues on the host:

- **Issue** — one command prints a URL for one session. TTL 15 minutes; the
  participant is on the call when it is issued; the token never reaches the
  audit log or the HTTP log.
- **Consume** — the URL creates a fresh synthetic identity
  (`pilot+P07@rinavi.test`, one per session label) and burns the invite.
  Identity is granted, not typed, so two participants cannot collide by
  sharing an address.
- **Re-issue and revoke** — one command each. Re-issuing invalidates the
  previous invite for that label, which is what a participant whose in-app
  browser reloaded mid-flow needs; revoking ends access immediately.
- **Attribution** — the sign-in's audit row carries the session label, so the
  log answers *which participant*, not *someone behind the gate*.
- **Off, then retired** — the flag is false outside pilot runs and is refused
  together with `dev_signin_enabled`; the path is retired at pilot close (#103)
  rather than left as a second sign-in.

**One identity per participant, always.** The invite now creates the identity,
so the rule is structural rather than procedural: one invite, one session label,
one account. It still depends on the wipe in §5 — a reused label reuses the
account, which is why the wipe is not optional.

**Operating commands.** Run these from the repository root on the host, with the
production environment loaded. The four sign-in settings are
`RINAVI_ENVIRONMENT=production`, `RINAVI_DEV_SIGNIN_ENABLED=false`,
`RINAVI_PILOT_INVITES_ENABLED=true` and an https
`RINAVI_PILOT_INVITE_BASE_URL`. They are not the whole production config:
the web build must name the API in `NEXT_PUBLIC_API_URL`, and the backend's
`RINAVI_CORS_ORIGINS` must name the web origin, or the browser will refuse the
sign-in request before it reaches the invite route.

**The settings as code.** `infra/compose/compose.pilot.yaml` fixes the four
sign-in settings, `RINAVI_COOKIE_SECURE=true` and the production environment in
the file itself, so an environment file cannot loosen them, and it refuses to
start when a hostname, the database password or the storage key file is missing.
The database and Redis publish no port; the backend and web publish on
`127.0.0.1` only. The storage key is a mounted file, not an environment value.
`infra/compose/.env.pilot.example` lists what to fill in (git-ignored once
copied to `.env.pilot`). Start it with:

```bash
cd infra/compose
docker compose --env-file .env.pilot -f compose.pilot.yaml up --build -d
```

`python3 scripts/check_pilot_compose.py` (also run in CI) checks that the file
still has this shape. It does not replace the closed-shape check below, which
tests the running stack.

Two more settings belong in the same file when the host is the operator's
machine behind a Cloudflare Tunnel:

- **`RINAVI_TRUST_PROXY_HEADERS=true`.** Every request reaches the app from the
  tunnel, so without it all participants share one per-IP rate-limit budget,
  and anyone on the internet who sends ten bad invites a minute (the
  `RINAVI_RATE_LIMIT_PILOT_INVITE` ceiling) would stop every real participant
  from signing in. Turn it on only while the tunnel is the sole way in; if the
  app can also be reached directly, a client could forge the header.
- **`RINAVI_PILOT_SESSION_TTL_HOURS`** (default 4). A session made from an
  invite lasts one supervised call, not the usual seven days. If it lapses
  mid-session, re-issue the invite for the same label.

**A new tunnel hostname changes four values together:**
`RINAVI_PILOT_INVITE_BASE_URL`, `RINAVI_WEBAUTHN_ORIGIN` (it is still
validated as https in production), `RINAVI_CORS_ORIGINS` and the web build's
`NEXT_PUBLIC_API_URL`. Change them as one step, restart, then run the closed-shape
check below before issuing any invite; an invite issued against the old
hostname points the participant at a dead address.

```bash
# issue a link for one session label (letters, digits, _ or -, up to 32)
python scripts/pilot_invite.py issue --label P07

# replace a lost or reloaded link; the previous active invite dies
python scripts/pilot_invite.py reissue --label P07

# end invite access and every live session for that label
python scripts/pilot_invite.py revoke --label P07
```

The issue/re-issue command prints the URL exactly once:
`https://<host>/invite#token=...`. Copy it to the private session channel; do
not paste it into a ticket, chat log or note. The token is in the fragment, so
the browser does not send it to the server or a proxy access log; the web page
reads it, clears the address bar and posts it in a JSON body. If the terminal
output is lost, re-issue rather than trying to recover the token: only its hash
is stored. The command refuses to run when the feature flag is off or when dev
sign-in is still on. `revoke` also ends the participant's live session, so it is
the incident response for "this link or session must stop now"; it does not
delete the account or its data.

Before exposing the tunnel, start the production configuration and check the
closed shape. One command runs all of the checks below (it exits 0 only when
every one passes, and does not follow redirects):

```bash
python3 scripts/pilot_closed_shape.py "$BASE"
```

The same checks by hand:

```bash
curl -s "$BASE/api/v1/auth/mode"
# {"dev_signin_enabled":false,"pilot_invites_enabled":true,"passkeys_enabled":false}
curl -s -o /dev/null -w '%{http_code}\n' "$BASE/docs"     # 404
curl -s -o /dev/null -w '%{http_code}\n' "$BASE/openapi.json"  # 404
curl -s -o /dev/null -w '%{http_code}\n' -X POST \
  -H 'Content-Type: application/json' \
  -d '{"email":"citizen@example.com"}' \
  "$BASE/api/v1/auth/dev-signin"   # 404: not a production path
```

**G4 clears only when the mode is used from a device that is not the
facilitator's, off the network, with cookies cleared; the config smoke above and
the operator's review of these commands belong in the same record.** An invite
working on the facilitator's laptop proves nothing.

### Operator command review — G4 (2026-12-06)

Part of G4 is a review of the commands the operator will actually run, not a
claim that they work. Reviewed by reading `scripts/pilot_invite.py`,
`backend/app/modules/identity/service.py`, `backend/app/core/config.py` and the
web page, and exercised against a scratch SQLite database in `test` mode.

**Checked and correct**

- **Refuses outside pilot mode.** `issue`, `reissue` and `revoke` all exit before
  touching the database unless `RINAVI_PILOT_INVITES_ENABLED` is true, so a shell
  with the wrong environment file cannot mint a link. The process enforces the
  same rule at `/auth/mode`, so a flag flipped after start-up does not widen
  access.
- **Refuses with dev sign-in on.** The settings validator rejects
  `dev_signin_enabled` and `pilot_invites_enabled` together in every environment,
  so the invite gate cannot be made optional by configuration.
- **Labels are normalised, not trusted.** `p07`, ` P07 ` and `P07` are one
  identity; anything outside letters, digits, `-` and `_` (up to 32) is refused
  before a row is written.
- **A link is printed once, in the fragment.** The URL is
  `<base>/invite#token=...`; only the SHA-256 hash is stored, and the page clears
  the fragment before posting the token in a JSON body. Audit rows carry the
  label, never the token or the synthetic address.
- **Re-issue kills the old link, keeps the identity.** An unconsumed invite for
  the label is revoked and audited before the new one is written; the old token
  then fails and the new one signs in as the same `pilot+<label>` identity.
- **Single use, expiry and revoke all fail closed.** A replayed token, an expired
  token and a revoked token each return the same generic 401; the consume is a
  conditional update, so two simultaneous uses cannot both win.
- **Revoke is the emergency stop.** It revokes every live invite for the label
  and every unrevoked session for that identity, and reports both counts. Zero is
  not an error, so a revoke of an already-wiped label is safe to run.

**Operator notes from the review**

- **Missing tables produce a traceback, not a refusal.** Run on a host whose
  database has not been migrated, `issue` fails with
  `no such table: pilot_invites` rather than a one-line message. Run
  `alembic upgrade head` before the first invite, not after a failed one.
- **A revoke run can report `0` sessions if the consume was not committed.**
  In the real flow the consume request commits before the operator runs revoke,
  so a separate process sees the session. My scratch script consumed and revoked
  inside one transaction and reported `0`; that was an artifact. Judge revoke by
  the invite count plus a sign-in check (`/auth/me` returning 401), not by the
  session count alone.
- **The printed expiry is UTC.** Convert before comparing it with a clock in
  IST.
- **A lost terminal output cannot be recovered.** Only the hash is stored, so
  re-issue rather than hunting for the token.

This review does not clear G4. G4 still needs the host production-config smoke
and a sign-in from a device that is not the facilitator's, off the network.

## 3. Before the first session — the gate

No session runs until every row is CLEARED or explicitly accepted with a
reopen trigger. Status is re-checked the day before, not copied from here.

| # | Gate | State | Owner |
|---|---|---|---|
| G1 | Item 82 evidence exists — the problem is understood before the product is tested | BLOCKED, no sessions run | Owner (`../discovery/`) |
| G2 | Item 83 qualified review has signed off | BLOCKED, external | Owner → reviewer |
| G3 | Host chosen and deployed, TLS terminating at the edge, one worker | **HOST DECIDED** — operator machine + Cloudflare Tunnel at rung 2 (ADR-0004); deployment and config smoke PENDING until item 83 clears | Owner + YooExE |
| G4 | Pilot sign-in mode live (§2, D10): production posture, `dev_signin_enabled=false`, `pilot_invites_enabled=true`, and a single-use invite signs a fresh participant in from a device that is not the facilitator's, off the network | **BUILT (#103), VERIFICATION PENDING** — local production-config smoke passed 2026-12-05 (health 200, mode closed, docs and OpenAPI 404, dev-sign-in 404); operator command review done 2026-12-06 (§2); host smoke and the non-facilitator/off-network browser check outstanding | YooExE + Owner |
| G5 | `RINAVI_STORAGE_DIR` known and recorded, with `RINAVI_STORAGE_ENCRYPTION_KEY_FILE` beside it and a copy of the key outside the vault; one worker; rate-limit storage `memory://` documented as single-process | CLEARED in config, values PENDING with the host. Key-copy policy decided 2026-12-06 (§11): owner-held encrypted removable drive | YooExE + Owner |
| G6 | The wipe in §5 rehearsed against a throwaway account on the host, with the verification command in the log | **PENDING** — a 2026-12-06 rung-1 Docker rehearsal passed (script + verifier, blobs, both invite states, audit severing; `../evaluation/session-wipe-drill.md`); the host rehearsal and the manual browser/export/folder checks are outstanding | Owner + YooExE |
| G7 | Backup and restore drill — YooExE's task A7 — done, **including the blob key**; until then "deleted" is final and a disk failure is total loss | **PENDING** — the 2026-12-06 rung-1 drill restored dump + vault + key and matched document bytes (`../evaluation/backup-restore-drill.md`); the host run with the approved encrypted drive and production config is still outstanding | YooExE + Owner |
| G8 | Support person, channel and hours named in §7 | **CLEARED 2026-12-06** — owner-only asynchronous support; person, private channel and hours recorded in §7, with no in-session support | Owner |
| G9 | Consent forms printed twice, private folder path recorded, session log created, recording tool decided | **PREPARED 2026-12-06** — no recording (typed notes only); private folder, session log and incident log created outside the repo; two-copy form pack generated. Printed copies and owner attestation pending, and the form stays draft until G2 | Owner |
| G10 | Blob encryption at rest (item 101) | **CLEARED in code** — AES-GCM blobs, production refuses to start without a key. For synthetic sessions it is not a gate; it is the gate the moment a real document is involved, and the key then needs G5, G6 and G7 behind it | YooExE |
| G11 | Participants are 18 or over | **CLEARED in the script** — question 1 of the screening script asks it as a yes/no; a minor stops before consent is taken | Owner |

**Producing the G6 and G7 records.** `python scripts/pilot_drill.py` (needs only
Docker and Python 3.12+) rehearses both on a throwaway local stack with synthetic
data: it builds the backend image, starts PostgreSQL 16 and the API with a fresh
blob key, seeds two participants, takes the dump, a tar of the vault and a copy of
the key under one cut, destroys the source stack and the original key, restores
from the backup directory alone, reads a document back byte-for-byte, shows that a
different key cannot read it, then wipes the second participant and runs
`verify_wipe.py`. It writes `g7-backup-restore-record.md` and `g6-wipe-record.md`
only if every check passed (otherwise `drill-FAILED.md`, which clears nothing), and
prints the two `RINAVI_BACKUP_DRILL_FILE` / `RINAVI_WIPE_RECORD_FILE` lines for the
preflight. It proves the procedure at rung 1, not the pilot host's disk or key
custody. G6 is worded "on the host", so whether a rehearsal on another machine is
accepted is the owner's call. Re-run it on the pilot host once it exists.

G10 is deliberately in this table as a non-gate: it is the row most likely to be
mistaken for one. The pilot's documents are marked SPECIMEN, and the privacy
notice says so. Add a real document and this row flips to BLOCKED.

G11 is a gate because D1 put children's data on the real-data horizon (an income
certificate is often requested for a scholarship, and the applicant can be a
minor). Verifiable parental consent is not set up, so the pilot stays adults
only; a minor's session is out of scope until that changes, and a participant who
turns out to be under 18 stops before consent is taken. The screening script
(`../discovery/02-recruitment-and-screening.md`) now asks the question directly,
first, before anything else about the attempt.

## 4. Session lifecycle

| When | Do | Where it is recorded |
|---|---|---|
| T−1 day | Confirm time and channel; send the participant briefing (`../discovery/01-participant-briefing.md`); check the host is up and the gate still rejects an unauthenticated request | Session log |
| T−30 min | Fresh synthetic email created for this participant; storage directory listed and its current contents noted; export folder emptied; consent form printed | Session log |
| T−0 | Run `pilot-plan.md` §4: interview first, consent, walkthrough, close. `../discovery/04-facilitator-script.md` §1–§3 and §5 apply unchanged; its demo section is this pilot's walkthrough | Note, same day |
| T+0 | **Wipe (§5) before anything else.** The next participant's identity is created after the wipe, never before | Wipe log |
| T+2 h | Note written and coded (`../discovery/05-note-template-and-coding.md`), measures entered | Note |
| T+5 days | Nothing is due; do not re-open the note. Corrections are appended, dated | Note |
| Weekly | Gate re-check (§3); storage directory count reconciled against the session log; notes labelled | Runbook check |

**Incidents during a pilot session:** `04-facilitator-script.md` predates OPS-07.
Its instruction, under *Stop conditions*, to record an incident in
`docs/evaluation/` does not override OPS-07 or §8 of this runbook: record it in
the private incident log. This note covers pilot sessions only and changes
nothing else in the script.

**Recording decision (G9):** no audio, video or screen recording. Notes are typed
or handwritten; the consent form (`recording-consent.md`) offers notes, quotes
and screenshots only. If this changes, choose a tool, private storage and
retention before the session and reopen G9.

## 5. The wipe — between participants

Run this after **every** session, including a session that ended badly. The
default is that no participant's account outlives their session; the
alternative (participants keep accounts) is an open decision in `pilot-plan.md`
§12, and choosing it means changing `retention-policy.md` first, not this list.

Step 1 is the deletion contract, not just a button press: `retention-policy.md`
§3 records what the wipe takes (documents, profile values, drafts, cases,
consents), what it leaves (redacted audit rows, nothing else), and why a
withdrawn consent does not outlive its account. If a script replaces this list,
it implements that paragraph.

| # | Step | Expect | If it fails |
|---|---|---|---|
| 1 | Account screen → delete account | Redirect to sign-in, and `DELETE /auth/account` returns 204 | 503 means the storage purge failed and the account was kept. Retry once. If the second attempt also fails, stop the session and all pilot operations and follow **Failed deletion** below |
| 2 | Verify the participant's storage directory is gone | `$env:RINAVI_STORAGE_DIR` contains only the directories of accounts that should still exist — none for this participant | If it is still there, the purge did not complete; stop and follow **Failed deletion** below. Do not "delete it in Explorer" and move on: the row and the blob would then disagree |
| 3 | Delete the exported JSON from the downloads folder | The file is gone. It contains the account export the participant saw | — |
| 4 | Close the browser: every tab on the pilot origin, then the window | No live session left on the machine, and the profile directory is no longer open. The 204 already cleared the cookie | If a tab still shows the app after closing it, note it in the wipe line — a stuck tab is a fact to record, not a reason to skip the rest |
| 5 | Delete the browser profile, or clear storage for the origin | Next sign-in starts clean, from a profile with no session left in it | Use a dedicated profile per session, never the facilitator's main one. Chrome and Edge hold the directory open while the browser runs, so quit it rather than forcing the delete |
| 6 | Write the wipe line | Participant code, time, 204/503, directories remaining, export file deleted | — |

**Script path, and the evidence to keep.** Steps 1 and 2 also have a command
form, and that is the one the wipe log records:

```
python scripts/wipe_session.py --user <participant-uuid>
python scripts/verify_wipe.py --user <participant-uuid> --label P07
```

Run them with `python` as shown: it works the same on Windows, macOS and Linux,
and does not depend on the file's executable bit (a checkout that lost it
answers "permission denied", exit 126, before the wipe has started).

`wipe_session.py` takes `--user` (or `--all` at close-out) and an optional
`--storage-dir`; both default their storage root to `RINAVI_STORAGE_DIR`, and
the database URL comes from `RINAVI_DATABASE_URL`. `verify_wipe.py` takes the
same `--user` and `--storage-dir`, plus `--label`, and reads the database and
the storage root with its own queries, not the wipe's: it is what makes the
deletion provable by
someone who did not run it. It prints every count it checked, and exits
non-zero naming the surviving rows or files. Paste that whole output — not a
verdict — into the wipe line for step 6. If the verifier exits non-zero, the
session's account did not fully go: stop, do not admit the next participant,
and follow **Failed deletion** below.

### Failed deletion (OPS-05, OPS-06)

A deletion attempt has failed when `DELETE /auth/account` returns 503 or
`wipe_session.py` exits non-zero.

1. After the first failed attempt, one retry is allowed.
2. If the second attempt fails, stop the session and all pilot operations. Admit
   no next participant. A storage directory still present after a deletion, or a
   verifier that exits non-zero, stops them in the same way at once.
3. Record the incident in the private incident log (§8).
4. Do not manually delete the participant's storage directory while
   corresponding database rows remain, whether in a file manager or from a
   shell.
5. Stop and investigate the storage fault. Resolve the cause before running the
   wipe again.
6. Run the documented wipe:
   `python scripts/wipe_session.py --user <participant-uuid>`
7. Run the independent verifier, whose queries are separate from the wipe's:
   `python scripts/verify_wipe.py --user <participant-uuid> --label P07`
8. The pilot does not resume until the verifier reports `verdict: clean` (exit
   0) and the step 2 check shows no directory for this participant. The
   verifier counts files, so an empty directory passes it. Paste its whole
   output into the wipe line.

If the cause cannot be resolved, or the result is not clean, the pilot stays
stopped.

*Changed 28 December 2026:* this section follows OPS-05 and OPS-06 in the
[owner decision record](../operations/phase-a-owner-decisions.md).

**G6 rehearsal (2026-12-06).** A throwaway P06 account was created through the
real invite path, given two consents, one document, one draft and a second
unconsumed invite, then wiped with `wipe_session.py`. The verifier exited 1
before and 0 after; every row and the blob were gone, the audit rows that named
the account survived severed, and the old cookie returned 401. Full output:
`../evaluation/session-wipe-drill.md`. This is rung 1 only; G6 stays **PENDING**
for the host rehearsal and manual steps 3-5 below.

Do the deletion **before** signing out. Signing out first ends the session, and
the account screen then asks you to sign in again. In invite-only mode that means
the facilitator issues a fresh invite for the same label (old link dead); the
account is still there and the deletion is still owed. If that is not possible,
stop and escalate: do not delete the directory by hand, because the row and the
blob would then disagree.

*Changed 29 November 2026:* steps 1 and 5 used to be one line, "sign out, then
delete the account" — an order that made the deletion step unreachable. The steps
are now in the order that works: the account goes first, and the browser closes
before its profile is deleted, because a browser that is still open holds the
directory. `retention-policy.md` §3's deletion contract is unchanged.

**The key.** The blobs are ciphertext, but one key unlocks every account's files
and it survives the per-session wipe. So a directory left behind is still
readable, to the app and to anyone holding the key: it must not be left there.
Treat it as a failed deletion and follow **Failed deletion** above. The
documented wipe command removes that participant's directory whether or not the
account rows still exist, so no deletion by hand is needed. Never delete it by
hand while corresponding database rows remain. The key is destroyed only at
close-out (§6, step 3). After that, ciphertext left on the disk has no reader.

What the wipe does **not** remove, and why that is acceptable here:

- **Audit rows.** They survive account deletion by design (`retention-policy.md
  §3`), with the actor link severed and the details redacted — an email on
  `account.deleted` is replaced before storage (`data-map.md` §audit). They are
  the security record and the only way to investigate an incident. They are also
  the reason the close-out in §6 ends with dropping the database.
- **The participant's own browser history**, if they used their own device and
  the facilitator screen-shared nothing. Say in the close that they can clear
  it; do not remote into their machine to do it.

### Wipe log (private folder, one line per session)

```text
P-code | date | delete 204/503 | dirs remaining after | export file deleted |
browser profile deleted | facilitator initials | note
```

## 6. Pilot close-out

`retention-policy.md` §6 is the authority; the operator's version:

1. Tell every participant the deletion date in writing, before it happens.
2. Delete every remaining account through the app (the tested path).
 For the bulk close-out, `scripts/wipe_session.py --all` with the app
 stopped does the same per account and writes the `account.deleted` row for
 each (`retention-policy.md` §3); `--user <uuid>` wipes one account.
3. Stop the app, delete the vault directory **and the key file**, drop and
   recreate the database — the key deletion is what makes any ciphertext left on
   the disk unreadable, and the database drop is the only way to clear audit rows.
   Then destroy the G7 backup set and the second key copy on the removable drive
   (§11), and record both destructions.
4. Delete the pilot folder (notes, screenshots) and record the
   deletion in `../evaluation/` with no personal data.
5. Write the completion date into the session log and the wipe log.

`scripts/wipe_session.py --all` empties the storage root and every user-scoped
row, but it deliberately keeps audit rows severed and does not touch the key
file or the database, so step 3 stays manual there. Run it with the app
stopped: doing it while the app runs is how a blob is orphaned.

## 7. Support

The confirmed support model is OPS-04 in the
[owner decision record](../operations/phase-a-owner-decisions.md).

| Field | Value |
|---|---|
| Support person | Abhinav Sharma (owner) |
| Channel | One owner-operated asynchronous channel: a private support mailbox. The address is recorded in the private support rota and given in the briefing. It must never appear in GitHub: not in a file, issue, pull request or commit. One channel only, and no document or photograph intake |
| Hours | Monday–Friday, 10:00–18:00 IST |
| First response | Next working day. Support is not monitored during a session; a mid-session email is triaged afterwards. Nothing in a 25-minute pilot session is an emergency except an incident (§8) |
| During a session | No in-session support. The facilitator does not answer support messages until the session ends |

This is an owner-only asynchronous model: there is no second person. The
briefing tells the participant exactly this, so the next-working-day promise is
not mistaken for live help.

**Support may:** explain a screen, ask what the participant saw, reschedule,
take a bug report in words, point at the export caveat.

**Support may never:** accept a document or a photograph through any channel,
ask for or collect identity numbers, passwords, OTPs or CAPTCHA information,
submit anything anywhere, promise an outcome, or remote into a participant's
device. A document or photograph offered in support is refused in one sentence
and deleted; the refusal is logged as an incident, not a ticket.

**Screenshots:** whether support may receive a screenshot of the prototype is
undecided (R1 in `reviewer-brief.md`). This runbook does not authorise support
to request or accept one.

Canned replies, used verbatim:

> "Thanks — can you tell me which screen you were on and what it said? Please
> don't send any document or ID number."

> "That's a known limitation of the prototype: it starts a draft for you and
> you submit it yourself at the official portal. It can't submit for you."

> "We can book another slot on [date]. The prototype has no saved progress, so
> you'd start from the beginning."

The third reply is only true while the wipe runs after every session. If a
participant's account is kept, the sentence changes — another reason the
default is deletion.

## 8. Incidents

| Level | Definition | Response |
|---|---|---|
| **S1** | A real document, real Aadhaar number, portal credential, OTP or other real personal data entered the system | Stop the session. Delete the document and the account immediately (the 204 path). Record in the incident log with no personal data. Facilitator tells the owner the same day; the owner decides whether the privacy notice, the exported findings or the accepted-risk list changes |
| **S2** | Data unavailable or lost — a 503 purge, a missing blob, a failed delete, a wiped database | Stop the pilot until the cause is known. Nothing is retried more than once. Record |
| **S3** | A session blocked — host down, sign-in broken, upload rejected, gate locked out | Reschedule; if it recurs across two sessions, the next session does not run until fixed |

An incident is recorded even when nothing was exposed, and the record never
contains the participant's data. If an S1 involves data the participant
supplied, tell them what was deleted and when; do not describe the system's
internals to them.

For a failed account deletion or a storage fault, **Failed deletion** in §5 also
applies: knowing the cause is not enough to resume. The cause must be resolved
and the verifier must report a clean state. The wipe run after the cause is
resolved is the recovery step, not another blind retry.

### Private incident record (OPS-07)

Keep one private incident log, outside GitHub. Each record has:

- incident reference;
- date;
- severity;
- actions taken;
- resolution.

It holds no participant details, identity information or document contents.
Copy the blank
[incident log template](../operations/incident-log-template.md) to the approved
private operational location before recording anything. Do not write that
location in this repository.

### Public reporting (OPS-07)

Actual incident records never go in `docs/evaluation/` or anywhere else in this
repository. Where public reporting is necessary, only a strictly anonymised and
approved summary may be published. No public record contains participant
information.

### Independent review (OPS-08)

Significant incidents should receive independent review where practical. **No
second reviewer is currently appointed.** Owner-only handling is the actual
current arrangement, and nothing may claim that independent oversight exists.
This is an outstanding governance limitation: the appointment and escalation
arrangement is still to be made.

## 9. Rule updates — keeping the pack true

The pilot's knowledge of the service is the pack
(`catalog/services/edistrict/income-certificate/`): fee, indicative processing
time, the four checklist groups, the eight form fields and the declaration.
Every one of those can change without RINAVI noticing, and a session then tests
a product that is confidently wrong.

**Monthly, and before any session after a gap of two weeks:**

1. Open both sources listed in `service.json` (`edistrict.delhigovt.nic.in`,
   `revenue.delhi.gov.in`) and re-read the fee, the processing time, the
   document list, the form fields and the declaration.
2. Compare against `versions/<latest>/service_pack.json` and `service.json`.
3. Classify any difference: **documents** (checklist groups), **fields**
   (form template), **money/time** (metadata), **wording** (declaration or
   official-channel steps), or **URL** (a source moved).
4. If something changed: bump `pack_version` (minor for wording, major for
   documents or fields), update the pack and `service.json` together, run the
   loader test, and record the change and the date in the session log's
   "pack in use" column.
5. If the change is material and cannot be re-verified before the next
   session — a new document requirement, a fee, a changed declaration — **pause
   sessions for that pack** rather than run them against a stale pack.

D5 already nominates `last_verified` as an optional pack key, and it lands with
YooExE's loader work (B7's prerequisite). Until a pack carries the field, the
session log's "pack in use" column is the record — and a session run against a
pack whose date cannot be shown should not be counted as evidence that the pack
is current.

The pilot never opens the portal, so a portal outage cannot break a session. It
only makes the official-channel guidance harder to confirm; if the portal is
down when a participant asks what to do next, the answer is "submit it there
yourself when it is back", not a phone number you found in a search result.

## 10. Measurement

`pilot-plan.md` §7 defines the four measures. The operator's job is recording
them the same way every time:

| Measure | Recorded | Definition (do not improvise a second one) |
|---|---|---|
| Unaided completion | Yes/no + the screen where they stopped | Reached the export control with zero facilitator input. A nudge is not unaided. If item 102 is not deployed, record "not collectable" |
| Time on task | Stopwatch, whole minutes | First click on the pilot origin to the export control. Pauses for questions count. A participant who gives up has no time and is a non-completion |
| Trust | The two answers verbatim | Never a rating you assign |
| Blockers | Ranked, each with screen and second | Never summarised as a count |

The comparison number — the manual packet baseline — is defined in
`../discovery/07-baseline-metrics.md` §B and is measured once with a staff dry
run. Do not compute it from pilot sessions.

## 11. Backup and restore

**TECHNICAL DRILL PASSED — HOST REPEAT PENDING (YooExE task A7, gate G7),
YooExE + Owner.** There is no operational backup yet (the 2026-12-06 drill was a
local rehearsal), but the custody and retention policy is decided:

- **Host key.** `RINAVI_STORAGE_ENCRYPTION_KEY_FILE` stays beside the vault on
  the host, readable only by the account that runs the app. It is not copied
  into the repository, email, chat or a cloud drive.
- **Second copy.** The owner keeps one copy of the key on a full-volume-encrypted
  removable drive, held separately from the host. The drive is unlocked only for
  a backup or restore, has no auto-unlock, and is disconnected again afterwards.
  Its recovery key is held in a sealed physical copy separate from the drive,
  not on the drive, in the repository or in a cloud account.
- **Backup set.** One set is a database dump, an archive of the whole vault
  directory and the key copy, written together under one timestamp on that
  drive. Taken after a wipe, it carries no live participant account, only the
  audit rows that survive deletion. The drive also holds nothing else. The owner
  is the only person who unlocks it.
- **When.** Take a set only between sessions, after the §5 wipe, when no
  participant account is live. Never during a session. A restore therefore
  cannot bring a deleted participant back; a mid-session disk failure loses that
  session, which is accepted for synthetic data. The G7 drill may use a
  disposable drill account, wiped and its set destroyed after verification.
- **Retention.** Keep one verified set and the previous set only until the new
  restore passes; then delete the previous set. Destroy every set and the second
  key copy at close-out (§6). Do not keep a backup after the pilot.
- **No other copy.** No cloud backup, no email attachment, no repository copy and
  no second person's device. This is sufficient for the synthetic pilot; a real
  document requires a separate custody decision and, normally, two-person
  control.

The drill must show: a database dump, a vault archive and the key copy taken
under the same cut; the app restored on a clean volume; the restored database
readable; **one restored document's bytes readable with the saved key**; and the
restore time recorded. A backup that omits
`RINAVI_STORAGE_ENCRYPTION_KEY_FILE` restores rows that point at ciphertext
nobody can open. Until the host drill passes, a disk failure loses whatever is
not in a verified set. After it, a between-session failure restores the clean
state and a mid-session failure loses that session — acceptable for synthetic data,
unacceptable as a launch posture, so it is a WP11 item (85) as well as a gate
(G7).

The 2026-12-01 drill at rung 1 proved the database half only. The 2026-12-06
drill at rung 1 restored the dump, the vault archive and the key copy and matched
the document bytes (`../evaluation/backup-restore-drill.md`); the technical half
is proven. **G7 stays PENDING** for the host repeat with the approved drive and
the production configuration — and that cannot run until the host is deployed.

## 12. What this runbook does not cover

- **Recruiting participants** — `pilot-plan.md` §3 and
  `../discovery/02-recruitment-and-screening.md`.
- **The questionnaire** — `../discovery/03-interview-guide.md`.
- **The consent interview** — `recording-consent.md` §6.
- **A real document, real Aadhaar value or portal session** — out of scope until
  item 83 and item 101 clear.
- **Pricing, support SLAs beyond the pilot, and hosting cost** — WP11.
- **Production hardening** — the development-mode posture in §2 is a pilot
  compromise, not a deployment plan.

## Review trigger

Rewrite this runbook when any of these changes: the topology in §2, the wipe
script, the backup drill, the pack schema, the pilot plan's measures, or the
first real document. Each is a change to what an operator does under pressure.
