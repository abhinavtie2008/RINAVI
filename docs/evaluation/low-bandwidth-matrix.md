# Low-bandwidth & mobile matrix (Q5)

**Status:** measured 2026-12-04 against a production build of `apps/web` on `main` at
`81a37c6` plus the changes in this branch, with the local API on `http://localhost:8000`.
The three-journey sample is complete for **Rung 1** (local loopback). Rungs 2–4 still need a
real off-network mobile connection; one laptop on one connection cannot answer for a village.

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
