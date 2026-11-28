# Pilot preflight run log (Q2)

- **Date:** 2026-11-29
- **Commit:** `main` @ `b82ff70` (plus `scripts/pilot_preflight.py`)
- **Host:** Windows 10/11 (PowerShell, Python 3.15, Docker not installed on this host)

## Command

```powershell
$env:RINAVI_ENVIRONMENT = "development"
$env:RINAVI_STORAGE_DIR = "C:\Users\Ayush Sinha\.gemini\antigravity\scratch\RINAVI\backend\data\vault"
$env:RINAVI_HEALTH_URL = "http://localhost:8000/api/v1/health"
py scripts/pilot_preflight.py --no-prompt
```

## Observed output (local host without Docker compose stack running)

```text
RINAVI Pilot Preflight (runbook §3, gates G1–G11)
GATE  VERDICT  CHECKS                                            EVIDENCE
----  -------  ------------------------------------------------  ----------------------------------------
G1    UNKNOWN  Item 82 discovery evidence exists                 non-interactive run; owner attestation required before session
G2    UNKNOWN  Item 83 qualified legal review signed off         non-interactive run; owner attestation required before session
G3    FAIL     Host deployed, TLS at proxy, one worker           GET http://localhost:8000/api/v1/health failed: <urlopen error [WinError 10061] No connection could be made because the target machine actively refused it>
G4    UNKNOWN  Pilot sign-in mode (#103) verified off-network    UNKNOWN until #103 is built and verified off-network on a non-facilitator device
G5    PASS     Storage dir, environment, one worker, rate limit  env=development, storage_dir=C:\Users\Ayush Sinha\.gemini\antigravity\scratch\RINAVI\backend\data\vault (exists), workers=unset (default single-process), rate_limit=memory://
G6    UNKNOWN  Between-session wipe rehearsed and logged         RINAVI_WIPE_RECORD_FILE is not set; no wipe rehearsal record found
G7    UNKNOWN  Backup and restore drill done (incl. blob key)    RINAVI_BACKUP_DRILL_FILE is not set; no backup/restore drill record found
G8    UNKNOWN  Support person, channel, and hours named          non-interactive run; owner attestation required before session
G9    UNKNOWN  Consent forms, folder, session log, recording     missing env input(s): RINAVI_PILOT_FOLDER, RINAVI_SESSION_LOG, RINAVI_RECORDING_DECISION
G10   N/A      Blob encryption at rest (item 101)                not applicable — synthetic documents only (AES-GCM required before first real document)
G11   UNKNOWN  Participants confirmed 18 or over                 non-interactive run; owner attestation required before session

Summary: 1 PASS, 1 FAIL, 8 UNKNOWN, 1 N/A — 8 gate(s) UNKNOWN (owner decides whether a session runs).
EXIT=1
```

## Re-run against the compose stack

Once Docker Desktop is running:

1. Start the compose stack:
   ```bash
   docker compose -f infra/compose/compose.yaml up --build -d --wait
   ```
2. Re-run `py scripts/pilot_preflight.py` (interactively, without `--no-prompt`) and update the table above so `G3` shows the live health response (`200 {"status": "ok"}`) and `EXIT=0`.
