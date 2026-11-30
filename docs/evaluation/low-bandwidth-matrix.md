# Low-bandwidth & mobile matrix (Q5)

**Status:** prepared 2026-11-29 against `main` @ `b82ff70`. **Measurements: PENDING** — Chromium/Playwright and Docker are not installed in this environment, so live Slow 3G timings and transferred page weights are marked `UNKNOWN` until executed against the stack.

> Per project rule 6: *never a number you did not measure*. Every unmeasured timing or byte count below stays `UNKNOWN`, with the exact procedure required to settle it.

## 1. Measurement configuration

- **Viewport:** `360×640` CSS px (small Android phone baseline; narrower than Q3's `390×844`).
- **Network profile (Chromium CDP `Network.emulateNetworkConditions`):**
  - Download throughput: `500 kbps` = `62,500` bytes/s
  - Upload throughput: `500 kbps` = `62,500` bytes/s
  - Latency (RTT): `400 ms`
  - These are the numbers every row below assumes. Chrome's Slow 3G preset has changed
    across versions (older builds used 400 kbps / 2000 ms), so the first run must record
    the browser build and the exact CDP values it used; a run at 2000 ms RTT is a
    different profile and needs its own rows, not a parenthetical.
- **Client request bounds observed in code** (`apps/web/src/lib/api.ts`):
  - Standard JSON requests (`apiFetch`): `REQUEST_TIMEOUT_MS = 30_000` (30 s)
  - Document uploads (`apiUpload`): `UPLOAD_TIMEOUT_MS = 120_000` (120 s)
- **Test payload:** two in-memory synthetic PDFs (`income.pdf`, `identity.pdf` from `apps/web/e2e/helpers.ts`, ~600–900 bytes each) plus a larger multi-page synthetic PDF (e.g. 2–5 MB) to stress `apiUpload`.

## 2. Upload-to-packet journey timing (360×640, Slow 3G)

| # | Step | Route | Measured duration (s) | Transferred weight (KB) | Pass / Watch / Fail | What settles `UNKNOWN` |
|---|---|---|---|---|---|---|
| 1 | Cold load & sign-in (`dev-signin`) | `/` | `UNKNOWN` | `UNKNOWN` | `UNKNOWN` | Run Chromium with Slow 3G throttling against compose stack and record HAR / `performance.getEntriesByType('navigation')` |
| 2 | Open vault & grant `documents.processing` | `/vault` | `UNKNOWN` | `UNKNOWN` | `UNKNOWN` | Measure route bundle + consent grant round-trip under 400 ms RTT |
| 3 | Upload `income.pdf` & `identity.pdf` (inline parse) | `/vault` | `UNKNOWN` | `UNKNOWN` | `UNKNOWN` | Measure `POST /api/v1/vault/documents` round-trip vs `UPLOAD_TIMEOUT_MS` (120 s) for both ~1 KB and 5 MB PDFs |
| 4 | Open profile, grant `profile.storage`, promote & confirm 6 fields | `/profile` | `UNKNOWN` | `UNKNOWN` | `UNKNOWN` | Measure 6 sequential `POST /confirm` requests under 400 ms RTT |
| 5 | Open applications, grant `applications.preparation`, create draft | `/applications` | `UNKNOWN` | `UNKNOWN` | `UNKNOWN` | Measure route + `GET /catalog/services` + `POST /applications/drafts` |
| 6 | Fill purpose, fill 3 evidence groups (2 PDFs), toggle `#declaration`, complete draft | `/applications/[id]` | `UNKNOWN` | `UNKNOWN` | `UNKNOWN` | Measure 5 sequential mutations under 400 ms RTT; check 30 s `REQUEST_TIMEOUT_MS` headroom |
| 7 | Open case & view printable packet | `/locker/[id]/packet` | `UNKNOWN` | `UNKNOWN` | `UNKNOWN` | Measure cold-cache packet render + horizontal overflow at `360×640` |
| **Total** | **End-to-end journey (target ≤ 25–30 min pilot budget)** | — | `UNKNOWN` | `UNKNOWN` | `UNKNOWN` | Sum of measured steps on 1 run + median of 3 runs |

## 3. Known code-level bandwidth observations

These facts are directly observed in the codebase (not estimated timings):

1. **Sequential mutations add RTT multiples.** On `/profile`, clicking `Confirm` sends one `POST` per value (`6` sequential clicks); on `/applications/[id]`, saving `purpose`, attaching 3 evidence groups, and checking `#declaration` are `5` separate sequential requests. At 400–2000 ms RTT, each click waits a full RTT while buttons enter `busy` state.
2. **Inline PDF parsing shares the upload timeout.** `POST /api/v1/vault/documents` runs `process_document` inline during the upload request (`v1-checklist.md` item 33) against a 120 s client `UPLOAD_TIMEOUT_MS`. On a slow uplink with a multi-MB PDF, upload transfer time + parse time both count toward that 120 s ceiling.
3. **No third-party CDN assets.** CSP (`apps/web/next.config.ts`) and `apps/web/src/app/layout.tsx` serve self-hosted assets only (`'self'`), avoiding external font/script stalls on restricted networks.

## 4. Verdict per D1 hosting rung (`ADR-0004`)

| Rung | Topology | Verdict | Evidence / Condition |
|---|---|---|---|
| **Rung 1** | Local loopback compose stack | `UNKNOWN` | Not run with Slow 3G CDP throttling yet; establish baseline first |
| **Rung 2** | Cloudflare Tunnel on operator machine | `UNKNOWN` | Operator residential uplink adds an asymmetric hop before participant Slow 3G; **one device on one connection cannot answer for a village** — must test from a real off-network mobile connection (also required by G4) |
| **Rung 3** | Oracle Cloud Always Free VM (Mumbai/Hyderabad) + reverse proxy | `UNKNOWN` | Removes operator uplink bottleneck; proxy timeouts must be configured ≥ `30 s` request / `120 s` upload (`ADR-0004`) |
| **Rung 4** | Paid VM or managed PaaS | `UNKNOWN` | Reached only post-pilot after processor review (`ADR-0004`); CDN edge caching can reduce static JS weight |

## 5. How to run and populate this matrix

Once Docker and Node 24 are available:

1. Boot the compose stack: `docker compose -f infra/compose/compose.yaml up --build -d --wait`.
2. Run Chrome DevTools / Playwright with `viewport: { width: 360, height: 640 }` and CDP `Network.emulateNetworkConditions({ offline: false, latency: 400, downloadThroughput: 62500, uploadThroughput: 62500 })` (62,500 B/s = 500 kbps; 51,200 B/s is the older 400 kbps preset and must not be mixed in).
3. Record transferred bytes from the Network tab (disable cache for cold-load rows) and wall-clock seconds per step, then replace `UNKNOWN` cells with dated measurements (`YYYY-MM-DD`, device, location, carrier).
