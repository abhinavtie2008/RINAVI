# Low-bandwidth & mobile matrix (Q5)

**Status:** measured 2026-12-04 against a production build of `apps/web` on `main` at
`81a37c6` plus the changes in this branch, with the local API on `http://localhost:8000`.
The three-journey sample is complete for **Rung 1** (local loopback). Rungs 2–4 still need a
real off-network mobile connection; one laptop on one connection cannot answer for a village.

**Follow-up, 29 December 2026:** [§6](#6-follow-up-29-december-2026) compares `main` with the
draft-review branch. §1–§5 are the 4 December record and are left as written; no rung verdict
changes. The script has changed since (see §6.3), so the two dates are not like-for-like.

> Per project rule 6: *never a number you did not measure*. Values below come from
> `apps/web/e2e/low-bandwidth.spec.ts`; the optional run is skipped unless
> `RINAVI_LOW_BANDWIDTH=1`.

## 1. Measurement configuration

- **Build:** `npm run build` then `npm start` (production bundle, not the dev server).
- **Viewport:** `360×640` CSS px.
- **Network profile (Chromium CDP `Network.emulateNetworkConditions`):**
  - Download throughput: `500 kbps` = `62,500` bytes/s
  - Upload throughput: `500 kbps` = `62,500` bytes/s
  - Latency (RTT): `400 ms`
  - Cache disabled; service worker bypassed.
- **Client request bounds** (`apps/web/src/lib/api.ts`):
  - Standard JSON requests: `REQUEST_TIMEOUT_MS = 30_000`
  - Document uploads: `UPLOAD_TIMEOUT_MS = 120_000`
- **Payload:** two in-memory synthetic PDFs from `apps/web/e2e/helpers.ts` (about 0.6–0.9 KB
  each), plus a padded 5 MB PDF for the large-upload row.
- **Timing and bytes:** wall-clock around each step, then `Network.loadingFinished`
  `encodedDataLength` summed for every request the step made. This is **downloaded** data:
  the HTML document, JS chunks and API responses. Request bodies are not included by that
  CDP counter; the upload rows name their payload sizes separately. Browser-cache hits are
  excluded because the cache is disabled.

## 2. Upload-to-packet journey (360×640, 500 kbps, 400 ms RTT)

Median of three runs. The per-run spread was under 4% for the total.

| # | Step | Route | Median duration (s) | Median bytes (KB) | Requests | Verdict |
|---|---|---|---|---|---|---|
| 1 | Cold load and dev sign-in | `/` | 7.2 | 306 | 32 | Pass |
| 2 | Open vault and grant `documents.processing` | `/vault` | 7.0 | 298 | 31 | Pass |
| 3 | Upload `income.pdf` and `identity.pdf` (about 1.6 KB up) | `/vault` | 2.0 | 1.8 down | 2 | Pass |
| 4 | Open profile, grant `profile.storage`, promote and confirm six values | `/profile` | 13.5 | 307 | 47 | Pass |
| 5 | Open applications, grant `applications.preparation`, create draft | `/applications` | 9.4 | 317 | 42 | Pass |
| 6 | Fill purpose, attach three evidence groups, declare, complete draft | `/applications/[id]` | 6.5 | 28.6 | 15 | Pass |
| 7 | Grant tracking, open case and printable packet | `/locker/[id]/packet` | 4.4 | 42.5 | 14 | Pass |
| **Total** | **End-to-end journey (pilot budget 25–30 min)** | — | **49.9** | **1,301 down** | **183** | **Pass** |

The packet page had `scrollWidth === innerWidth === 360`, so the final route does not
introduce horizontal overflow at the measured width.

### 5 MB upload

| Payload | Duration (s) | Transferred | Verdict |
|---|---|---|---|
| Padded 5 MB PDF, one upload | 87.3 | 5,120 KB up + 0.9 KB down | **Watch** |

The 5 MB row is one run, not a three-run median, because its purpose is the 120 s
`UPLOAD_TIMEOUT_MS` ceiling rather than journey variance. At 500 kbps the transfer alone is
about 84 s, and the measured request took 87.3 s including parse and framing. That passes,
but leaves only 33 s of headroom. At 400 kbps the same body needs about 105 s before parsing,
which is too close to the ceiling to promise. Keep the 120 s ceiling, keep the 10 MB upload
cap, and do not lower either without a new measurement at the pilot's actual uplink speed.

The full journey with the 5 MB fixture took 138.6 s and 1,301 KB down (plus the 5 MB upload),
still far inside the 25–30 minute pilot budget.

## 3. Known code-level bandwidth observations

These are observations from the codebase, separate from the measured timings:

1. **Sequential mutations add RTT multiples.** `/profile` sends one `POST` per confirmed
   value, and the draft sends separate requests for purpose, three evidence attachments and
   the declaration. At 400 ms RTT each click waits a full RTT while the control is busy.
2. **Inline PDF parsing shares the upload timeout.** `POST /api/v1/vault/documents` parses
   during the upload request, so transfer time and parse time both count against 120 s.
3. **No third-party CDN assets.** CSP and the layout serve self-hosted assets only, so a
   restricted network does not add a font or script stall to every page.

## 4. Verdict per D1 hosting rung (`ADR-0004`)

| Rung | Topology | Verdict | Evidence / condition |
|---|---|---|---|
| **Rung 1** | Local loopback compose stack | **Pass for the measured journey; Watch on 5 MB uploads** | 49.9 s and 1.3 MB downloaded end-to-end at 500 kbps / 400 ms RTT; a 5 MB upload took 87.3 s of the 120 s ceiling |
| **Rung 2** | Cloudflare Tunnel on operator machine | `UNKNOWN` | The operator's residential uplink adds an asymmetric hop before the participant's Slow 3G. Must be measured from a real off-network phone, not this laptop. |
| **Rung 3** | Oracle Cloud Always Free VM (Mumbai/Hyderabad) + reverse proxy | `UNKNOWN` | Proxy timeouts must be at least 30 s request / 120 s upload (`ADR-0004`); measure from the same off-network phone. |
| **Rung 4** | Paid VM or managed PaaS | `UNKNOWN` | Reached only after the pilot and processor review; CDN edge caching may reduce static JS weight. |

Rung 1 passing does **not** promote Rung 2. It establishes that the application itself is not
the bottleneck on a constrained link; the operator uplink and the mobile radio remain
unmeasured.

## 5. How to reproduce

```powershell
cd apps/web
npm run build
npm start
# in another terminal
$env:RINAVI_LOW_BANDWIDTH='1'
npx playwright test e2e/low-bandwidth.spec.ts
# optional 5 MB row
$env:RINAVI_LOW_BANDWIDTH_LARGE='1'
npx playwright test e2e/low-bandwidth.spec.ts
```

The run writes `apps/web/test-results/low-bandwidth-results.json` and prints the same JSON.
Record the date, browser build, device and network in this file when the Rung 2/3 runs happen.

## 6. Follow-up, 29 December 2026

Native local testing in a Linux sandbox. This is **not** container, Compose, pilot-host or
off-network verification. All documents and identities were synthetic.

### 6.1 What was compared

| | Commit |
|---|---|
| Baseline: `main` | `8f6c89fc0c928c1956da7253db6cc7bb31aa9379` |
| Updated: PR #275 head | `c7aa313030bc6755f99aa80496aacf37ae994363` |
| Included in the updated commit: PR #274 | `a87f12bcadefb1b04a5100d4164d490897dfc31c` |

The backend, the web package files and `apps/web/src/lib/api.ts` are identical in the two
commits. The differences are in the web draft and application-list screens and their tests.

### 6.2 Environment

- **Machine:** Ubuntu 24.04.5, 2 CPUs, 7 GB RAM. Runs were sequential.
- **Backend:** Python 3.14.6, FastAPI 0.165.0, uvicorn 0.54.0 (one process), SQLite 3.53.1,
  local file vault, storage encryption on with a random key per trial,
  `RINAVI_ENVIRONMENT=development`, `RINAVI_DEV_SIGNIN_ENABLED=true`, default rate limits.
- **Frontend:** Node 22.23.5, Next.js 16.5.1 production build, `next start`.
- **Addresses:** servers bound to `127.0.0.1`; the browser used `localhost:3000` and
  `localhost:8000`.
- **Browser:** Playwright 1.65.2 driving Chrome for Testing headless shell **158.0.8127.88**.
  This Playwright version expects 159, which could not be downloaded in the sandbox.
- **Fonts:** the build could not reach Google Fonts. Geist and Geist Mono Latin files from the
  `@fontsource-variable` npm packages (29,836 and 23,364 bytes) were supplied to both builds
  through `NEXT_FONT_GOOGLE_MOCKED_RESPONSES`. Font bytes may differ from a normal build.
- **Network:** the §1 profile (360×640, 500 kbps each way, 400 ms, cache disabled, service
  worker bypassed, 30 s JSON and 120 s upload client timeouts).
- **State:** each trial had a new database, vault, server processes and sign-in address.
- **Units:** KB = 1,024 bytes, as in §2.

### 6.3 Why the script stopped at draft completion

The unchanged script failed on both commits at step 6. `POST
/api/v1/applications/drafts/{id}/complete` returned **403** and the page said "Allow case
tracking on the Consent page, then finish the draft."

Since `84619e3` (5 December, #211), completing a draft requires `locker.tracking` consent as
well as `applications.preparation`. The script was last changed on 4 December (`a58d582`) and
still allowed tracking only after completion. This is **an outdated test journey**, not an
application defect, a timing problem or a network failure.

The correction allows tracking before the draft is created, using the same `allowTracking`
helper as the other browser tests, and measures it as step **4b**. Step 7 now covers only the
case and the packet. No timeout or expectation on the journey's outcome was relaxed. The
script also now records request-body sizes, request totals and HTTP errors.

### 6.4 Results

Three trials per commit, alternating. Each cell is *median duration / downloaded / requests*.

| Journey step | Baseline median | Updated median | Difference | Result |
|---|---|---|---|---|
| 1 Cold load and dev sign-in | 7.15 s / 311.7 KB / 34 | 7.17 s / 314.1 KB / 34 | +0.02 s / +2.3 KB / 0 | Pass, unchanged |
| 2 Vault consent | 6.98 s / 302.5 KB / 31 | 7.01 s / 304.8 KB / 31 | +0.03 s / +2.3 KB / 0 | Pass, unchanged |
| 3 Upload two PDFs | 1.72 s / 1.8 KB / 2 | 1.72 s / 1.8 KB / 2 | 0 | Pass, unchanged |
| 4 Profile: consent, promote, confirm | 12.36 s / 311.4 KB / 47 | 12.40 s / 313.7 KB / 47 | +0.04 s / +2.3 KB / 0 | Pass, unchanged |
| 4b Allow application tracking | 7.03 s / 293.7 KB / 29 | 7.06 s / 296.0 KB / 29 | +0.03 s / +2.3 KB / 0 | Pass, unchanged |
| 5 Preparation consent and **draft creation** | 9.34 s / 322.2 KB / 42 | 11.45 s / 353.1 KB / 49 | **+2.11 s / +30.9 KB / +7** | Pass, **slower** (§6.5) |
| 6 Fill, attach, declare, **complete** | 5.61 s / 30.4 KB / 15 | 5.65 s / 30.4 KB / 15 | +0.04 s / 0 / 0 | Pass, unchanged |
| 7 Case and **printable packet** | 3.15 s / 41.2 KB / 11 | 3.16 s / 41.2 KB / 11 | 0 | Pass, unchanged |
| **Total journey** | **53.30 s** | **55.61 s** | **+2.32 s (+4.3%)** | Pass |
| **Total downloaded** | **1,614.9 KB** | **1,655.1 KB** | **+40.2 KB (+2.5%)** | Pass |
| **Total requests** | **211** | **218** | **+7** | Pass |
| **5 MB upload request** (one run each) | 84.39 s | 84.39 s | 0 | Pass, **Watch** |

Totals by trial:

| Trial | Baseline | Updated |
|---|---|---|
| 1 | 53.36 s / 1,617.2 KB / 212 | 55.65 s / 1,655.1 KB / 218 |
| 2 | 53.28 s / 1,614.9 KB / 211 | 55.61 s / 1,655.1 KB / 218 |
| 3 | 53.30 s / 1,608.8 KB / 210 | 55.55 s / 1,657.4 KB / 219 |

- **All steps passed in all six trials.** The total duration varied by 0.1 s or less per commit.
  Step 7 varied between 10 and 12 requests (35–44 KB) across the six trials.
- **Upload payloads** (request bodies, the same on both): 2,232 bytes in total, of which step 3
  is 1,808 bytes (976 and 832).
- **Errors and retries:** the only HTTP error was the expected `401 GET /api/v1/auth/me` before
  sign-in. No request failed. The web client has no retry logic and Playwright retries were 0.
- **Packet reflow:** `scrollWidth === innerWidth === 360` in every trial.

**5 MB upload.** 5,243,857 bytes sent; `201` with 929–930 bytes received; the request took
84.4 s and the row showed **Ready** after 85.2 s. The margin to the 120 s upload timeout is
**35.6 s**. The transfer alone accounts for about 84 s at this rate, so the §2 caution about
slower uplinks still applies. These are single runs.

### 6.5 The one slowdown: opening a new draft

*Measured* (request list from one extra run per commit): the updated draft page makes seven
more requests. They are a second `GET /api/v1/consent/grants` and a new
`GET /api/v1/profile/values`, each with a CORS preflight, two prefetches of `/profile` and one
more JavaScript file. About 23.5 KB of the extra download is JavaScript.

*Read from the code, not measured:* `DraftDetail` requests the draft, documents, grants and
profile values one after another, so each added call costs extra round trips. The form is set
as soon as the draft arrives, before the later calls, so it may be usable before step 5 ends;
time-to-form was not measured. Requesting documents and grants together would be a candidate
saving.

*Assessment:* the extra calls let the page say why a field was or was not pre-filled and where
a value came from. About 2 s once per draft opening looks acceptable for that, but it is a
product judgement. Completion and packet times did not change.

### 6.6 Limitations

- Loopback servers and Chromium network emulation, not a mobile radio or an operator uplink.
  Rungs 2–4 remain `UNKNOWN`.
- A different browser version and substitute fonts (§6.2). With the cache disabled, each full
  page load requested four font files, about 107 KB, for two distinct fonts.
- A step ends when its expectations pass and Playwright reports `networkidle`. After in-app
  navigation that can resolve early, so a few requests may be counted in the next step.
- **Do not compare §6 totals with the 49.9 s / 1,301 KB / 183 of 4 December.** Step 4b is a
  new full page load, step 7 no longer includes the consent click, `main` has moved 56 commits,
  and the browser and fonts differ.
- This benchmark does not complete Work Package 1B. VoiceOver and other accessibility evidence
  are tracked separately in `accessibility-audit.md`.

### 6.7 Commands

```bash
# API: use a new database and vault directory for every trial
cd backend
export RINAVI_ENVIRONMENT=development RINAVI_DEV_SIGNIN_ENABLED=true
export RINAVI_DATABASE_URL="sqlite+aiosqlite:////tmp/trial/rinavi.db"
export RINAVI_STORAGE_DIR=/tmp/trial/vault
export RINAVI_STORAGE_ENCRYPTION_KEY="$(head -c 32 /dev/urandom | base64)"
mkdir -p /tmp/trial/vault
python -m alembic upgrade head
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000

# Web, in a second terminal
cd apps/web
npm ci && npm run build && npx next start -H 127.0.0.1 -p 3000

# Measurement, in a third terminal
cd apps/web
RINAVI_LOW_BANDWIDTH=1 npx playwright test e2e/low-bandwidth.spec.ts
RINAVI_LOW_BANDWIDTH=1 RINAVI_LOW_BANDWIDTH_LARGE=1 npx playwright test e2e/low-bandwidth.spec.ts
```

To measure `main`, run the corrected `low-bandwidth.spec.ts` against a checkout of `main`.
