# G7 backup, restore and key-custody rehearsal (sandbox)

**Date:** 2026-12-25. **Gate:** G7 stays **PENDING**.

**Status: PARTIAL.** The technical procedure passed in a sandbox. The
physical-drive and custody checks were **blocked** and were not performed. This
is not G7 clearance, not authorisation for a pilot, and not a change to the
custody or retention policy in `pilot-runbook.md` §11.

| Part | Result |
|---|---|
| Backup set (dump, vault archive, key copy) under one cut | **Passed** (sandbox) |
| Restore into a separate database and directory; document bytes read with the restored key | **Passed** (sandbox) |
| Failure cases (5) reported as failed restores | **Passed** (sandbox) |
| Wipe of the drill identity from both environments, verifier clean | **Passed** (sandbox) |
| Backup set and every temporary artefact destroyed | **Passed** (sandbox) |
| Approved BitLocker drive: encryption state, unlock, recovery-key custody, no cloud sync, space, owner-only access | **Blocked** (not run) |
| The same run on the operator-controlled Windows machine | **Not done** |

## Why the drive checks are blocked

This work ran in an Anthropic cloud coding sandbox. It cannot see the operator's
Windows machine, its removable drive or its BitLocker state, and the session's
plan has no computer control. No ordinary USB drive or other folder was
substituted for the approved drive. The "backup root" below is a scratch folder
in the sandbox. It proves the procedure and **nothing** about the drive's
encryption, who can open it, or where its recovery key is held.

## What was already proven, and what this adds

| Item | 2026-12-01 | 2026-12-06 | This run |
|---|---|---|---|
| Database dump and restore, row counts equal | yes | not recorded (document list only) | yes, every table |
| Vault archive and key copy, document bytes equal | no | yes, one document | yes, with a profile value, draft and case also read back |
| Restore into a clean environment | scratch cluster | containers | separate database and directory, native |
| Key match without showing the key | no | yes | yes, by SHA-256 |
| Same-cut check across the three artefacts | no | no | yes (every `documents` row has its blob and no blob lacks a row) |
| Failure cases | no | no | five, each reported as a failure |
| Database-only restore cannot pass as complete | no | no | yes |
| Wipe the drill identity from source **and** restored copy | no | not on the restored copy (the wipe was drilled separately, `session-wipe-drill.md`) | both, verifier clean |
| Destroy the backup set, check it is gone | no | temporary tree removed | yes, with leftovers checked |
| Approved drive and custody | no | no | **no** |

## Environment

| Component | Value |
|---|---|
| OS | Linux 6.18 sandbox (not the operator's Windows machine) |
| Python | 3.14.6 |
| PostgreSQL | server 16.15; `pg_dump`/`pg_restore` 16.15 |
| Docker | not used (native rehearsal; Docker Hub is blocked in the sandbox) |
| Application | `main` at 8f6c89f, schema revision `d9e3b6a1f472` |
| Application configuration | development environment, pilot invites on, dev sign-in off, encrypted blobs with a key file generated for the run, cookie not secure, loopback only |
| Backup root | a scratch folder standing in for the drive |

## Procedure

Run by `scripts/g7_backup_rehearsal.py` (new in this change), with the
application stopped, reading the same `RINAVI_*` environment the app reads:

```text
python scripts/g7_backup_rehearsal.py --backup-root <folder> --evidence-file <file>
```

1. Refuse to start if any account exists, if invites already exist for the drill
   label, if dev sign-in is on, or if the database host is not loopback.
2. Start its own source instance on `127.0.0.1`, create the drill identity
   through the pilot-invite path, grant four consents, upload two SPECIMEN text
   documents, promote and confirm profile values, complete a draft into a case,
   record a `submitted` event, and leave a second draft open.
3. Check every vault blob carries the AES-GCM header and none contains the
   SPECIMEN text.
4. **The cut:** stop the only writer, record row counts, then write one
   `g7-drill-<timestamp>` set containing `db.dump` (`pg_dump -Fc`),
   `vault.tar.gz`, an exact copy of `storage.key`, and a manifest with each
   artefact's SHA-256, the row counts, the vault file list and the schema
   revision.
5. Restore into a new database and new temporary directories (never the source),
   with `pg_restore --no-owner --exit-on-error`, and run the checks below.
6. Damage a private copy of the set five ways and require each restore to fail.
7. Wipe the drill identity from both environments with `wipe_session.py`, read
   both back with `verify_wipe.py`, and replay the old session cookie against
   both.
8. Delete exactly the files it wrote, then the set directory, drop the restored
   database, remove its temporary directory, and list what is left.

## Results

### The backup set

| Item | Value |
|---|---|
| Cut | 2026-12-25T09:45:03Z, after the source application was stopped |
| `db.dump` | 36,581 bytes |
| `vault.tar.gz` | 727 bytes (2 blobs) |
| `storage.key` | 45 bytes; copy equals the source key by SHA-256 (not displayed) |
| `manifest.json` | 952 bytes |
| Set contents | exactly those four files |
| Backup duration | 57 ms in total (dump 55 ms, archive 2 ms, key copy under 1 ms) |

### Source and restored database

Row counts at the cut, all equal on the restored copy (the drill compares every
table in `public`): `users` 1, `sessions` 1, `credentials` 0, `pilot_invites` 1,
`consent_records` 4, `documents` 2, `extracted_fields` 9, `profile_values` 6,
`application_drafts` 2, `application_cases` 1, `case_events` 2, `audit_events`
53, `alembic_version` 1. The restored schema revision equals the source.

### Restore checks (all passed)

| Check | Result |
|---|---|
| Artefacts present and equal to the manifest checksums | pass |
| `pg_restore --exit-on-error` | pass, 63 ms |
| Row counts and schema revision equal the source | pass |
| Vault archive extracts completely; files equal the manifest | pass, 1 ms |
| Every `documents` row has its blob and no blob lacks a row | pass (2 and 2) |
| Key copy equals the source key | pass |
| Restored application starts with the restored key | pass, 624 ms |
| Restored application listens on loopback only | pass (one listener, 127.0.0.1) |
| Pre-backup session authenticates on the restore | pass (200) |
| Restored document bytes read through the API | pass, SHA-256 `2a4b5786...971bf7`, equal to the uploaded SPECIMEN text, 32 ms |
| Profile values, drafts and case readable | pass (6, 2, 1) |

The whole restore and verification took 1,275 ms. These timings come from a
dataset of a few kilobytes and say nothing about real workloads.

The loopback check reads the listening sockets. It does not observe outbound
traffic. No outbound attempt was seen during the run, and the application was
given no external URL, but outbound traffic was not captured.

### Failure cases

Where a damaged file would already fail its manifest checksum, the manifest was
regenerated to match, so the later restore checks had to catch the damage on
their own. Each case used a private copy; the source data was never damaged.

| Case | Reported as | Why |
|---|---|---|
| Incomplete vault archive (truncated) | **failed** | archive does not extract (`EOFError`) |
| Missing key copy | **failed** | key file absent |
| Failed database restore (truncated dump) | **failed** | `pg_restore` exited non-zero |
| Missing vault archive (database-only restore) | **failed** | vault absent; the "application restore complete" check cannot pass |
| One blob altered (mismatched document bytes) | **failed** | restored application returned 503 reading the document; the AES-GCM tag no longer verifies |

A database restore that succeeded without its vault and key is reported as an
incomplete application restore, not as success.

### Wipe, old session and destruction

| Check | Source | Restored |
|---|---|---|
| `wipe_session.py` exit | 0 | 0 |
| `verify_wipe.py` | `verdict: clean`, all counts 0, `blobs: 0`, `audit: severed=54 referencing_user=0` | the same |
| Old session cookie, `GET /auth/me` | 401 | 401 |

After the run, independent of the script: the backup folder was empty, no
temporary directory remained, no restored database remained (the only database matching
the drill's naming was the source), the source vault was empty, no listener was left on the two
ports, and the only key file on disk was the source key. One empty file named
`storage.key` in `/tmp`, dated 2026-12-09, predates this work and was not
touched.

## Findings

1. **The harness had a false-pass bug, found and fixed.** On the first run the
   "altered blob" case was accepted because the real restore's application was
   still listening on the restore port, and the variant's health check reached
   that server instead of its own. The script now refuses to start an
   application on a port already in use and stops the real restore's
   application before the failure cases. Without that, a check could have
   passed for the wrong reason. The fixed run rejected the case because the
   decryption failed.
2. **`scripts/g7_backup_rehearsal.py` is native.** It needs `pg_dump`,
   `pg_restore` and `psql` and a backend virtualenv, and it starts its own
   application. A stack run only through Docker Compose would need the database
   reachable on loopback; `scripts/pilot_drill.py` remains the container path
   and cannot write to the removable drive.
3. **The only live service needs an identity document**, and the classifier
   requires an Aadhaar-shaped field to produce one. The drill uses the
   placeholder `0000 0000 0000`, which is not a valid number. No real number,
   credential, OTP or portal was involved.

Unit tests for the script's guards (it deletes only its own files, refuses a
non-loopback database, checks database names, builds the damaged archives the
restore must reject, refuses dev sign-in) are in
`backend/tests/unit/test_g7_backup_rehearsal.py`.

## The drive and custody checks (not run)

These are the checks the task asked for on the operator's Windows machine. They
were **not performed**. The commands below are read-only, were **not run or
tested anywhere**, and are given so the owner can run them. They print no key,
password or recovery code; do not add `RecoveryPassword` to any selection.

```powershell
# Run in an elevated PowerShell. Replace E: with the approved drive's letter.
Get-BitLockerVolume -MountPoint E: |
  Select-Object MountPoint, VolumeStatus, EncryptionMethod, EncryptionPercentage,
                ProtectionStatus, LockStatus, AutoUnlockEnabled | Format-List
(Get-BitLockerVolume -MountPoint E:).KeyProtector |
  Select-Object KeyProtectorType          # types only, never the password value
Get-Volume -DriveLetter E | Select-Object FileSystemType, Size, SizeRemaining, DriveType
Get-ChildItem E:\ -Force | Select-Object Name   # names only
icacls E:\
```

| Check | What a pass looks like | Needs |
|---|---|---|
| Encryption state | `VolumeStatus` FullyEncrypted, `ProtectionStatus` On | the command above |
| Owner can unlock | the owner unlocks it with their method; `AutoUnlockEnabled` is False | the owner |
| Recovery key held separately | the sealed physical copy exists and no recovery-key file is on the drive (the name listing shows none) | the owner, physically |
| Not cloud-synchronised | no sync client (OneDrive, Dropbox, Google Drive and similar) is configured to include the drive or a folder on it | the owner, in each client's settings |
| Space and filesystem | free space far above the set size (this set is about 40 KB); NTFS or exFAT | the command above |
| Owner-only access | `icacls` shows only the intended operator, SYSTEM and Administrators; the drive holds nothing else | the command above |

Do not format, repartition, change BitLocker, or move the recovery key as part
of these checks.

## Not covered

- The approved drive, BitLocker, custody and owner-only access (blocked above).
- The operator's Windows machine, its PostgreSQL build and the Docker Desktop
  path; no Compose run (images cannot be pulled in the sandbox).
- Real data volume, a long backup, point-in-time recovery or a restore from an
  older schema; source and restore are the same revision.
- Scheduling, retention across sets (keeping one verified set plus the previous
  one) and the close-out destruction in §6. This run created and destroyed one
  drill set, as the §11 drill exception allows.
- Outbound network traffic from the restored application (listeners only).
- The web app and pack files.

## Remaining G7 work

1. The owner runs the drive checks above and records the results, without any
   key or recovery code.
2. Repeat this rehearsal on the operator-controlled machine with
   `--backup-root` set to the approved, unlocked drive. Confirm afterwards that
   the drive holds nothing, and lock it and disconnect it.
3. Record that run in `docs/evaluation/` with the same fields.
4. Owner decisions about custody, retention and the gate itself. This report
   changes none of them.
