# Backup and restore drill — verification log

Evidence for A7 in the engineering work package (checklist item 85, the
backup/restore drill the WP8 pilot plan needs a number for).

- **Date:** 2026-12-01
- **Host:** Windows 10.0.26300, Git Bash; 8 CPUs, 16 GB RAM, ARM64 laptop
  running the x64 PostgreSQL binaries under Windows emulation
- **PostgreSQL:** 16.4 (EnterpriseDB Windows x64 binaries), source and
  scratch clusters on `127.0.0.1` ports `55432` and `55433`
- **Target rung (ADR-0004):** **rung 1 — local only**, nothing reachable
  from the internet; the item 83 legal review has not signed off, so no
  tunnel and no VM exists yet
- **Data:** synthetic only — three participants, nine text documents, three
 drafts (two completed into cases, one unfinished), created through the public
 API (`/auth/dev-signin`, vault upload, profile promotion, draft, complete,
 case events)
- **Result:** **row counts and the end-to-end read pass; the 2026-12-01 drill
  fails for document bytes** (finding 1). The database half of a restore is
  proven, the file half is not covered by that drill. The 2026-12-06 drill below
  restores the vault and key and matches the document bytes. Gate G7
  (`pilot-runbook.md` §11) stays **PENDING** for the pilot host and the approved
  custody medium, not for the missing file half.

## Why this drill and what the number means

The work package asks for one measured number: how long a backup and
restore takes, for the pilot plan. Decision D1 landed as **ADR-0004, the
pilot hosting ladder** (accepted 2026-11-24). It requires the drill to run
"against whichever rung is live when the drill happens" and to record that
target in the drill output — hence the rung on the line above.

The live rung at the time of this drill was **rung 1**: the qualified
legal review of item 83 has not signed off, so nothing is reachable from
the internet and the pilot's own shape (rung 2, a Cloudflare Tunnel on
the operator's machine) does not exist yet. This run therefore measures a
local development host. Treat the timings as the order of magnitude of
the *procedure*, not as a prediction for a hosted pilot; re-measure at
rung 2 once item 83 is signed off.

## What was drilled

1. Migrate a scratch cluster to `alembic upgrade head`.
2. Seed synthetic participants through the API.
3. Sign a participant in, so a session row exists before the backup.
4. Record per-table row counts on the source.
5. `pg_dump -Fc`, timed.
6. Drop and recreate an empty database on the second cluster,
   `pg_restore --no-owner --exit-on-error`, timed.
7. Record per-table row counts on the restored copy and diff them.
8. Point a second API process at the restored database and read a case,
   a draft list and the document list using the **pre-backup session
   cookie**, then fetch one document's bytes.

## Data in the backup

```
users 3            documents 9           application_drafts 3
sessions 4         extracted_fields 33   application_cases 2
credentials 0      profile_values 18     case_events 5
consent_records 12 audit_events 84       alembic_version 1
```

- Database size: 8,983,011 bytes source, 8,950,243 bytes restored. The
 32,768-byte difference is exactly four 8 KiB pages; a restore rebuilds the
 relation files and they are not byte-for-byte comparable, so the row counts
 below are the equality check.
- Dump file (`-Fc`, default compression): **38,548 bytes**.
- Row counts on source and restored copy were **identical** (checked with
 an ad hoc `psql` count loop piped through `diff`; the equivalent loop is
 in Reproducing below and exits non-zero on any mismatch).

## Wall-clock time

Measured with `date +%s%3N` around the two commands. "Cold" is the first
run, with an empty page cache; "warm" is the same drill repeated. Warm rows
name their run count; the restore row has two because one repeat failed in
`dropdb` (finding 3).

| Step | Cold | Warm |
| --- | --- | --- |
| `pg_dump -Fc` | 2,589 ms | 370 / 375 / 383 ms (3 runs) |
| `pg_restore --no-owner --exit-on-error` | 3,626 ms | 353 / 462 ms (2 runs) |

The complete drill — counts on the source, dump, drop/recreate, restore,
counts on the copy, `diff` — took **6,155 ms** end to end on one warm run.
Roughly two thirds of that is the twelve count queries on each side, not
the backup itself.

## End-to-end read on the restored copy

With a second API process started against port `55433` and the cookie
captured before the dump:

| Request | Source (55432) | Restored (55433) |
| --- | --- | --- |
| `GET /api/v1/locker/cases/{id}` | 200 | 200, `DEL-2026-000123`, `acknowledged` |
| `GET /api/v1/applications/drafts` | 200 | 200 |
| `GET /api/v1/vault/documents` | 200 | 200 |
| `GET /api/v1/vault/documents/{id}/content` | 200 | **404** |

The restored copy authenticates the pre-backup session and returns the
same case, packet snapshot and event list. That is the read the work
package asked for.

## Findings

### 1. Blocker for the pilot plan: the dump does not contain the vault bytes

`documents` rows come back, so the app still lists every document and
still opens a case, but the file behind the row is gone:
`GET /vault/documents/{id}/content` returns 404 on the restored copy and
200 on the source. Document bytes live in `RINAVI_STORAGE_DIR`
(`/data/vault` in the compose stack), outside PostgreSQL.

A pilot backup procedure therefore needs **both** the dump and an archive
of the storage directory, taken under the same cut, and the restore
drill must re-check one document's bytes. Otherwise a "successful"
restore silently loses every participant's documents while continuing to
present their metadata. This is why the drill above is recorded as a
partial pass.

The archive is not enough on its own: blobs are AES-GCM ciphertext and the
key lives in `RINAVI_STORAGE_ENCRYPTION_KEY_FILE` (or
`RINAVI_STORAGE_ENCRYPTION_KEY`), outside the vault and outside the dump.
A backup that restores the directory without the key restores ciphertext
nobody can open, so the procedure is dump, archive the vault, and copy
the key file under the same cut.

Gate G7 (`pilot-runbook.md` §11) therefore stays **PENDING** after this
2026-12-01 record. The database half is measured; the blob-and-key half is not.
The 2026-12-06 drill below closes that technical half at rung 1. The gate still
needs the same drill on the pilot host with the approved encrypted drive; the
custody and retention policy is in `pilot-runbook.md` §11.

### 2. Restore needs `--no-owner`, or the application role first

Roles are cluster-level and are not in the dump. `pg_restore` into a
fresh cluster fails on ownership unless it runs as the same role or with
`--no-owner`. A scratch container that only has the `postgres` superuser
must either create the application role before restoring or use
`--no-owner`.

### 3. A live API blocks `dropdb`

The first attempt at a repeat run failed: `dropdb` reported
`database "rinavi" is being accessed by other users`, `createdb` then
failed, and `pg_restore` hit `relation "alembic_version" already exists`.
The drill must stop the API process before recreating the database, or
drop with `--force`. The counts still matched on that run only because
the previous restore was still in place — a reminder to check the restore
step's own exit status, not just the counts.

### 4. Timing says nothing about pilot scale

The dataset is 38 KB. Dump and restore time here is dominated by process
startup, not by data. The pilot number must be re-measured on the pilot
host with a realistic volume.

## Environment notes

- **Minor version differs from the compose stack.** The stack pins
  `postgres:16`; this drill used 16.4 because the host's Application
  Control policy blocks `plpgsql.dll` from the 16.10 binaries. Dump
  format is stable within a major version, but the pilot should run the
  same minor build as the pilot database.
- **No container runtime on this host.** Docker, Podman and WSL are all
  absent, so "scratch container" was realised as a second throwaway
  cluster on loopback. Nothing else about the procedure changed: dump
  and restore are the same commands the container path runs.
- **Dev sign-in was enabled** to seed and then authenticate the restored
  read. A hosted pilot must never set `RINAVI_DEV_SIGNIN_ENABLED`.

## Reproducing

```bash
# source cluster, migrated and seeded
pg_dump -h 127.0.0.1 -p 55432 -U postgres -Fc -f rinavi.dump rinavi

# scratch cluster
dropdb   -h 127.0.0.1 -p 55433 -U postgres --if-exists --force rinavi
createdb -h 127.0.0.1 -p 55433 -U postgres rinavi
pg_restore -h 127.0.0.1 -p 55433 -U postgres -d rinavi \
  --no-owner --exit-on-error rinavi.dump

# compare, table by table; exits non-zero on the first mismatch
# (the drill's own loop was ad hoc; this is the equivalent, not committed)
tables="users documents application_drafts sessions extracted_fields application_cases credentials profile_values case_events consent_records audit_events alembic_version"
for t in $tables; do
  a=$(psql -h 127.0.0.1 -p 55432 -U postgres -d rinavi -tAc "select count(*) from $t")
  b=$(psql -h 127.0.0.1 -p 55433 -U postgres -d rinavi -tAc "select count(*) from $t")
  printf '%-20s %s %s\n' "$t" "$a" "$b"
  [ "$a" = "$b" ] || { echo "MISMATCH $t"; exit 1; }
done

# and the read the drill is really about
curl -b cookie.txt http://127.0.0.1:8001/api/v1/locker/cases/<case-id>
curl -b cookie.txt http://127.0.0.1:8001/api/v1/vault/documents/<document-id>/content
```

## Second drill — 2026-12-06 (blob + key, local containers)

This is the missing half of the 2026-12-01 record. It is a **local rung-1
rehearsal**, not the pilot-host run; G7 stays PENDING for the host and the
approved drive.

- **Host:** same Windows host, Docker Desktop 29.9.3 with Linux containers.
- **Database:** PostgreSQL 16 container.
- **API:** `backend/Dockerfile` image built from the lock (Python 3.14-slim),
  one worker.
- **Storage:** `RINAVI_STORAGE_DIR=/data/vault` and
  `RINAVI_STORAGE_ENCRYPTION_KEY_FILE=/data/key/storage.key`, bind-mounted from
  a temporary directory.
- **Data:** one synthetic participant (`g7-drill@example.com`) created through
  `/auth/dev-signin` (drill only), one `documents.processing` consent, one text
  document.
- **Target rung:** rung 1, local only. No tunnel and no remote participant.

### Procedure

1. Stop the API. This is the cut: no writes after it.
2. `pg_dump -Fc` of the source database; `tar -czf` of the vault; copy the key
   file.
3. Record the source document's SHA-256 and the dump and archive sizes.
4. Start a second, empty PostgreSQL container and a clean vault directory.
5. `pg_restore --no-owner --exit-on-error`, extract the vault archive, copy the
   key.
6. Start a second API process against the restored database, vault and key.
7. Reuse the **pre-backup session cookie** to fetch the same document bytes.
8. Compare SHA-256 and check the document list.

### Result

**PASS for the technical drill.** The restored API authenticated the
pre-backup session, listed one document and returned the exact bytes.

| Check | Result |
|---|---|
| Source document SHA-256 | `92fb98c57f76fa2b31f7019b19572a52d20400d16e83b084b8b3fe935e09036a` |
| Restored document SHA-256 | `92fb98c57f76fa2b31f7019b19572a52d20400d16e83b084b8b3fe935e09036a` |
| Bytes match | yes |
| Restored document list | 1 |
| Key copy match (source → backup → restore) | yes |
| Dump / vault archive | 29,232 / 392 bytes |
| Dump SHA-256 | `9420025d4aec1994c0a9511713f64cd10258af7989ab3a3fdc1e0829d519c7fc` |
| Vault archive SHA-256 | `b83b47ee17ac2832b96498843ce139fb1d3b91cdd7e8b3ed7d2fcd282aa4ecfd` |

Timings (one run; tiny dataset, not pilot scale):

| Step | Time |
|---|---|
| `pg_dump -Fc` | 383 ms |
| Vault archive | 72 ms |
| `pg_restore` | 476 ms |
| Restored document fetch | 173 ms |

The cut was `2026-12-06T05:50:45Z`; the document id was
`cb84e30f-8b69-4725-965e-4219cf6cc4ee`. The temporary tree, including the key,
was removed after this record.

### Findings

1. **Windows `tar.exe` in PATH is not the Windows one.** The shell resolved
   `tar.exe` to the Git/MSYS build, which read `C:\...` as a remote host and
   failed with `Cannot connect to C: resolve failed`. Use
   `%SystemRoot%\System32\tar.exe` (bsdtar), or archive inside a Linux
   container.
2. **Dev sign-in rejects `.test` addresses.** `g7-drill@rinavi.test` returned
   422 (`special-use or reserved name`); the drill used
   `g7-drill@example.com`. The pilot invite path creates its own
   `pilot+P07@rinavi.test` identity directly and is unaffected; this is a
   drill-setup note, not a product change.
3. **A pre-backup cookie survives the restore.** The session row is in the
   dump, and the same cookie read the restored document. That is the strongest
   check that the API, database and key were restored together.
4. **Stop the API before the cut.** The restored state is only as consistent
   as the dump/vault/key cut; a live upload between them would leave a row
   without bytes or bytes without a row.
5. **The approved custody medium was not exercised.** The key was a temporary
   file on the host, not the owner's BitLocker drive. The drill proves the
   procedure, not the drive, the owner-only access or the sealed recovery key.

### What this drill does not cover

- The pilot host, rung 2, the Cloudflare Tunnel, production posture or a
  non-facilitator device.
- The approved encrypted removable drive, BitLocker unlock, owner-only access
  and the sealed recovery key. Those are operational steps in
  `pilot-runbook.md` §11 and must be part of the host run.
- Realistic data volume, a real participant or a long-running backup.
- Point-in-time recovery; this is a snapshot restore.
- A restore from an older schema; source and restore are the same revision.
- The web app or pack files; only the API, database, vault and key were in
  scope.

**G7 status:** technical gap closed at rung 1; gate **PENDING** for the host
repeat with the approved drive, once G3/G4 allow the host to run.

## What the 2026-12-01 drill does not cover

These limits belong to the 2026-12-01 drill; the 2026-12-06 drill above closes
the storage/key half at rung 1.

- **The compose stack itself.** No container runtime was available on the
 drill host, so `infra/compose/compose.yaml` — its healthchecks, named
 volumes and the wiring of `api`, `web` and `postgres` — was not exercised.
 Steps 5-8 ran against two native clusters on loopback, and item 84/85
 cannot be read as closed on this record until the drill runs the compose
 path.
- **Rungs 2-4 of ADR-0004.** Only rung 1 was measured. The pilot runs at
  rung 2 (Cloudflare Tunnel on the operator's machine), and rung 3 (an
  always-on VM) would change both the storage path and the restore target;
  the drill has to be re-run at whichever rung is live, with its target
  recorded, before a number goes into the pilot plan.
- **Item 83.** Nothing here was measured against a hosted environment,
  because the legal review has not signed off. No tunnel, VM, or remote
  participant was involved.
- **Realistic data volume.** Three participants and 38 KB of dump. No
  statement is made about dump or restore time at pilot volume, or about
  restore time growing with the storage directory.
- **The storage directory.** Not backed up and not restored here; finding
  1 is the consequence. No archive tool, retention or encryption for it
  was tested.
- **Point-in-time recovery.** No WAL archiving, so the drill proves a
  consistent snapshot restore, not recovery to a moment before a mistake.
- **Encryption at rest, off-host copies and key handling.**
- **Scheduling, retention and verification of an unattended backup job.**
  Everything here was run by hand.
- **Object storage (item 64).** The vault is local disk; a switch to
  object storage changes the file half of this procedure entirely.
- **Application-level checks beyond one case, one draft list, one
  document list and one document's bytes.** No packet export, no profile
  edit and no consent change was exercised against the restored copy.
- **A restore from a dump produced by an older schema.** Only
  `alembic upgrade head` → dump → restore of the same version was run.
- **The web app and the pack files** are untouched by a database restore
  and were not part of this drill.
