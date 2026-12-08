# Pilot preflight run log (Q2)

A recorded run of `scripts/pilot_preflight.py` against the gates in
`docs/compliance/pilot-runbook.md` §3 (G1–G11). The run below was taken against the
compose stack that CI and the demo use, with every input configured. **Re-record it
on the pilot host before the first session** and replace the runs below; the evidence
the pilot needs is the run made on the machine that hosts it, not this one.

- **Date:** 2026-12-08
- **Commit:** `main` @ `3dc8c2f` (the script's last change was #221)
- **Host:** Windows development host, Python 3.14.7, Docker 29.9.3; the stack from
  `infra/compose/compose.yaml` was up (postgres, redis, backend, web).

The storage path in G5 is the host-side setting (`backend\data\vault`), not the
stack's `vault_data` volume: the script checks the directory a host process would use,
and the demo stack keeps its own blobs inside the container.

## Command

```powershell
docker compose -f infra/compose/compose.yaml up --build -d --wait

$env:RINAVI_ENVIRONMENT = "development"
$env:RINAVI_STORAGE_DIR = "backend\data\vault"   # relative to the repo root
$env:RINAVI_HEALTH_URL  = "http://localhost:8000/api/v1/health"
python scripts/pilot_preflight.py --no-prompt
```

`--no-prompt` marks the owner-attestation gates (G1, G2, G8, G9, G11) UNKNOWN instead
of asking for an answer. The interactive run, without the flag, is the one that produces
the pilot's record.

## Run 1 — compose stack up

```text
RINAVI Pilot Preflight (runbook §3, gates G1–G11)
GATE  VERDICT  CHECKS                                            EVIDENCE
----  -------  ------------------------------------------------  ----------------------------------------
G1    UNKNOWN  Item 82 discovery evidence exists                 non-interactive run; owner attestation required before session
G2    UNKNOWN  Item 83 qualified legal review signed off         non-interactive run; owner attestation required before session
G3    UNKNOWN  Host deployed, TLS at proxy, one worker           GET http://localhost:8000/api/v1/health -> 200 ok, but HTTP only (no TLS); hosted pilot requires https://
G4    UNKNOWN  Pilot sign-in mode (#103) verified off-network    UNKNOWN until #103 is built and verified off-network on a non-facilitator device
G5    PASS     Storage dir, environment, one worker, rate limit  env=development, storage_dir=backend\data\vault (exists), rate_limit=memory://; one worker is the deploy default (docker-entrypoint pins --workers 1), not counted here
G6    UNKNOWN  Between-session wipe rehearsed and logged         RINAVI_WIPE_RECORD_FILE is not set; no wipe rehearsal record found
G7    UNKNOWN  Backup and restore drill done (incl. blob key)    RINAVI_BACKUP_DRILL_FILE is not set; no backup/restore drill record found
G8    UNKNOWN  Support person, channel, and hours named          non-interactive run; owner attestation required before session
G9    UNKNOWN  Consent forms, folder, session log, recording     missing env input(s): RINAVI_PILOT_FOLDER, RINAVI_SESSION_LOG, RINAVI_RECORDING_DECISION
G10   N/A      Blob encryption at rest (item 101)                not applicable — synthetic documents only (AES-GCM required before first real document)
G11   UNKNOWN  Participants confirmed 18 or over                 non-interactive run; owner attestation required before session

Summary: 1 PASS, 0 FAIL, 9 UNKNOWN, 1 N/A — 9 gate(s) UNKNOWN (owner decides whether a session runs).
EXIT=2
```

G3 is UNKNOWN by design on this host: the demo stack serves plain HTTP. A local run
cannot turn it into a PASS, and supplying an `https://` URL that does not exist would
be worse than an UNKNOWN.

## Run 2 — storage directory missing (negative control)

With the same inputs except `RINAVI_STORAGE_DIR` pointed at a path that does not exist:

```text
RINAVI Pilot Preflight (runbook §3, gates G1–G11)
GATE  VERDICT  CHECKS                                            EVIDENCE
----  -------  ------------------------------------------------  ----------------------------------------
G1    UNKNOWN  Item 82 discovery evidence exists                 non-interactive run; owner attestation required before session
G2    UNKNOWN  Item 83 qualified legal review signed off         non-interactive run; owner attestation required before session
G3    UNKNOWN  Host deployed, TLS at proxy, one worker           GET http://localhost:8000/api/v1/health -> 200 ok, but HTTP only (no TLS); hosted pilot requires https://
G4    UNKNOWN  Pilot sign-in mode (#103) verified off-network    UNKNOWN until #103 is built and verified off-network on a non-facilitator device
G5    FAIL     Storage dir, environment, one worker, rate limit  RINAVI_STORAGE_DIR missing or not a directory: C:\rinavi-missing-vault
G6    UNKNOWN  Between-session wipe rehearsed and logged         RINAVI_WIPE_RECORD_FILE is not set; no wipe rehearsal record found
G7    UNKNOWN  Backup and restore drill done (incl. blob key)    RINAVI_BACKUP_DRILL_FILE is not set; no backup/restore drill record found
G8    UNKNOWN  Support person, channel, and hours named          non-interactive run; owner attestation required before session
G9    UNKNOWN  Consent forms, folder, session log, recording     missing env input(s): RINAVI_PILOT_FOLDER, RINAVI_SESSION_LOG, RINAVI_RECORDING_DECISION
G10   N/A      Blob encryption at rest (item 101)                not applicable — synthetic documents only (AES-GCM required before first real document)
G11   UNKNOWN  Participants confirmed 18 or over                 non-interactive run; owner attestation required before session

Summary: 0 PASS, 1 FAIL, 9 UNKNOWN, 1 N/A — 9 gate(s) UNKNOWN (owner decides whether a session runs).
EXIT=1
```

## Run 3 — invalid environment (negative control)

With `RINAVI_STORAGE_DIR` back at the real directory and `RINAVI_ENVIRONMENT=staging`:

```text
RINAVI Pilot Preflight (runbook §3, gates G1–G11)
GATE  VERDICT  CHECKS                                            EVIDENCE
----  -------  ------------------------------------------------  ----------------------------------------
G1    UNKNOWN  Item 82 discovery evidence exists                 non-interactive run; owner attestation required before session
G2    UNKNOWN  Item 83 qualified legal review signed off         non-interactive run; owner attestation required before session
G3    UNKNOWN  Host deployed, TLS at proxy, one worker           GET http://localhost:8000/api/v1/health -> 200 ok, but HTTP only (no TLS); hosted pilot requires https://
G4    UNKNOWN  Pilot sign-in mode (#103) verified off-network    UNKNOWN until #103 is built and verified off-network on a non-facilitator device
G5    FAIL     Storage dir, environment, one worker, rate limit  invalid RINAVI_ENVIRONMENT='staging'; expected development, test, or production
G6    UNKNOWN  Between-session wipe rehearsed and logged         RINAVI_WIPE_RECORD_FILE is not set; no wipe rehearsal record found
G7    UNKNOWN  Backup and restore drill done (incl. blob key)    RINAVI_BACKUP_DRILL_FILE is not set; no backup/restore drill record found
G8    UNKNOWN  Support person, channel, and hours named          non-interactive run; owner attestation required before session
G9    UNKNOWN  Consent forms, folder, session log, recording     missing env input(s): RINAVI_PILOT_FOLDER, RINAVI_SESSION_LOG, RINAVI_RECORDING_DECISION
G10   N/A      Blob encryption at rest (item 101)                not applicable — synthetic documents only (AES-GCM required before first real document)
G11   UNKNOWN  Participants confirmed 18 or over                 non-interactive run; owner attestation required before session

Summary: 0 PASS, 1 FAIL, 9 UNKNOWN, 1 N/A — 9 gate(s) UNKNOWN (owner decides whether a session runs).
EXIT=1
```

The two negative controls exist so the PASS in Run 1 means something: a gate that
can only ever PASS is not a check. Each run fails on exactly the input it targets,
and the exit code follows the table — `1` for a FAIL, `2` for UNKNOWN without a FAIL.

## Exit codes

| Code | Meaning | What to do |
| --- | --- | --- |
| `0` | Every gate is PASS or N/A. | A session may run. |
| `1` | At least one gate is FAIL. | Fix it and re-run; do not start a session. |
| `2` | No gate failed, but at least one is UNKNOWN. | Not cleared. The UNKNOWN gates are attestations or missing records; the owner decides whether the session runs and records why. |

Only `EXIT=0` is a go. Run 1 above is the honest default on a working stack with no
attestations and no wipe or backup record yet — which is why the script exits 2 rather
than 0 in that state: a row of UNKNOWN gates with exit 0 reads as a pass to anyone
skimming the log.

## What the script can and cannot see

- **G3/G5:** the health endpoint, the storage directory, the key file (exists, non-empty,
  outside the vault) and the rate-limit backend are checked. The worker count is not
  visible from a shell script, so the evidence says where it comes from instead of
  implying a variable was read.
- **G6/G7:** the record file must be dated **and** mention what the gate is about — a
  wipe or its verification for G6, backup, restore and the blob key for G7. Anything
  less is UNKNOWN, not PASS; the script still cannot judge the record, so read it.
- **G9:** the folder and the session log must exist. "Printed twice" and "private
  folder" are asked of the owner, and a non-interactive run leaves G9 UNKNOWN.

## Re-record against the pilot host

1. Start the stack: `docker compose -f infra/compose/compose.yaml up --build -d --wait`.
2. Run `python scripts/pilot_preflight.py` interactively, without `--no-prompt`, and
   answer the attestation gates.
3. Expect G3 PASS over HTTPS, G5 PASS, G1/G2/G8/G9/G11 PASS from your answers, G6 and
   G7 PASS once the wipe and backup records exist and mention what the gates ask for,
   G4 PASS only after #103 is built and verified off-network on a non-facilitator
   device, and G10 N/A while only synthetic documents are used.
4. Replace the runs above with that run and its `EXIT=` line.
