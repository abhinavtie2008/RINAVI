# Unit economics — D1 hosting ladder rungs 2–4 (Q7)

**Status:** prepared 2026-11-29 against `main` @ `b82ff70`; refreshed 2026-12-08 against `main` @ `3dc8c2f` with the Q5 rung-1 volume (1.3 MB per session).
**Scope:** cost per 25–30 minute remote supervised pilot session across rungs 2, 3, and 4 of [ADR-0004](../architecture/decisions/0004-pilot-hosting-ladder.md). **No pricing recommendation** is made here.

> Every input below carries one of four labels. **`measured`** — observed in this repository or on this machine. **`quoted`** — the vendor's published words, checked on the date in [Sources](#sources); it is not a measurement of our account. **`assumed`** — a stated judgement with no evidence yet. **`UNKNOWN`** — nothing to go on. Per rule 6, a vendor's price is never labelled `measured`.

---

## 1. Per-session cost formula

$$\text{Cost per session} = \frac{\text{Fixed monthly infra} + \text{Fixed monthly tooling}}{\text{Sessions per month}} + \text{Variable compute/egress} + \text{Variable AI/OCR} + \text{Operator time cost}$$

In V1 (`v1-checklist.md` item 55 and `wp8-pilot-readiness.md` ledger item 8):
- **Variable AI / OCR / third-party API spend = `₹0` (`measured` by code inspection):** extraction is deterministic regex/rules (`backend/app/modules/documents/extraction.py`), images park as `needs_attention`, and there is no runtime outbound HTTP client, LLM SDK, email provider, or SMS/OTP gateway in `backend/pyproject.toml` (`httpx` is declared only under `[project.optional-dependencies].dev`, for tests).

---

## 2. Inputs by D1 hosting rung

### Rung 2 — Cloudflare Tunnel on operator machine (Pilot target)

| Cost component | Amount | Basis | Notes |
|---|---|---|---|
| Cloudflare Tunnel (`cloudflared` quick/named tunnel) | `₹0 / month` | `quoted` ([Zero Trust plans](https://www.cloudflare.com/plans/zero-trust-services/), read 2026-11-30) | The tunnel is not a paid add-on; confirm the tier on the rendered pricing page before the pilot — the vendor decides this line, not us |
| Compute / DB / storage | `₹0` incremental | `assumed` | Runs on the operator's existing laptop (`postgres:16`, `redis:7`, local disk); no purchase is planned, but no invoice was checked |
| AI / OCR / SMS / email | `₹0 / session` | `measured` (codebase) | No external APIs |
| Bandwidth / egress | 1.3 MB per session (downloaded) | `measured` (Q5 rung 1) + `assumed` tariff | 1,301 KB downloaded per end-to-end journey at 500 kbps / 400 ms RTT (Q5, 2026-12-04); ~26 MB/month at the assumed 20 sessions (39 MB at 30). Operator broadband is flat-rate here, so the marginal cash cost is `₹0`; on a metered link this volume, not a price, is what would be charged |
| Operator + support labour | `UNKNOWN` | — | About 80 minutes by procedure: 30 min setup + 25–30 min session + 5 min wipe + 15 min notes (`pilot-runbook.md` §4). Phase A has not run, so minutes per session are `assumed` from the procedure, and no hourly rate is set. At this rung this is the largest real cost and it is a person's time, not an invoice |
| **Infra cost per session** | **`₹0`** | `quoted` + `assumed` | No invoice at this rung; excludes the operator's device depreciation, electricity, and human time |

### Rung 3 — Oracle Cloud Always Free VM (India: Mumbai/Hyderabad)

| Cost component | Amount | Basis | Notes |
|---|---|---|---|
| Always Free ARM VM + block storage + reverse proxy | `₹0 / month` | `quoted` ([Oracle Always Free resources](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm), read 2026-11-30) | Subject to card verification, ARM capacity availability, and idle reclamation — the vendor can change the allowance |
| Domain / DNS (if named hostname used instead of tunnel) | `UNKNOWN` | `assumed` (~₹800–1,200/yr if purchased) | Optional if Cloudflare Tunnel continues over free/existing domain |
| AI / OCR / SMS / email | `₹0 / session` | `measured` (codebase) | Unchanged in V1 |
| Egress | `₹0` within the allowance | `quoted` ([10 TB/month outbound](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm), read 2026-11-30) + `measured` volume (Q5 rung 1: 1.3 MB/session) | 30 sessions at 1.3 MB is ~39 MB/month; even the 5 MB-upload journey is under 200 MB. Far below 10 TB, so this line is not the risk — the proxy's request timeout is |
| **Infra cost per session (at 20 sessions/mo, `assumed`)** | **`₹0`** (excl. optional domain) | `quoted` + `assumed` | The 20 sessions/month is assumed, not measured; domain amortization stays `UNKNOWN` until the domain choice is made |

### Rung 4 — Paid VM or managed PaaS (Real-data platform scale)

Rung 4 is triggered **only** after item 83, processor review (`ADR-0004`), and real-data security gates (item 64 object storage, item 67 PostgreSQL cutover, item 68 retention sweeps, item 33 async worker, and optionally item 70 OCR). None of those vendor contracts exist yet, so every Rung 4 monetary rate is **`UNKNOWN` / `assumed`**:

| Cost component | Driver | Status | What settles it |
|---|---|---|---|
| App + worker VM / managed container | Monthly fixed hosting | `UNKNOWN` | Provider quote after processor review (`ADR-0004`) |
| Managed PostgreSQL | Monthly fixed DB + backup | `UNKNOWN` | Provider quote (`item 67`) |
| Object storage + KMS key custody | GB-month stored + requests | `UNKNOWN` | Provider quote (`item 64`) × Q5/pilot retention size |
| Reverse proxy / WAF / TLS | Monthly fixed or included | `UNKNOWN` | Hosting choice (`item 58`) |
| OCR / inference (if item 70/33 triggers) | Per-page / per-document upload | `UNKNOWN` (`₹0` today) | Only non-zero if OCR API or GPU worker is added (`item 70`) |
| Support & incident response | Minutes per session / ticket | `UNKNOWN` | Measured from Phase A pilot notes & incident log |

---

## 3. Sensitivity template (Phase A still pending)

Q5 has measured `MB_per_session` for rung 1 (1.3 MB, 2026-12-04). Phase A has not run, so `sessions_per_month` and `operator_minutes_per_session` remain `UNKNOWN`. With those, evaluate Rung 4 with:

$$\text{Rung 4 infra cost per session} = \frac{\text{Monthly\_Compute} + \text{Monthly\_DB} + \text{Monthly\_Storage\_KMS}}{\text{Sessions\_per\_Month}} + (\text{Pages\_per\_Session} \times \text{OCR\_Cost\_per\_Page})$$

All monetary inputs for Rung 4 remain **`UNKNOWN`** until hosting, processor selection, and OCR scope decisions are made by the owner after the pilot.

## Sources

Read on 2026-11-30. The vendor pages are `quoted`, not `measured`: re-read them
before the pilot, because a change there changes this table, not the pilot.

- ADR-0004, [pilot hosting ladder](../architecture/decisions/0004-pilot-hosting-ladder.md) — which rung is chosen, and the close-out requirement behind Rung 4.
- Cloudflare, [Zero Trust plans](https://www.cloudflare.com/plans/zero-trust-services/) — the tunnel is not a paid add-on.
- Oracle, [Always Free resources](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm) — the Always Free ARM VM and "10 TB per month of outbound data".
- `backend/app/modules/documents/extraction.py` and `backend/pyproject.toml` — the `₹0` AI/OCR line: extraction is local regex/rules, and no runtime outbound HTTP client, LLM SDK, email or SMS provider is installed (`httpx` is a dev-only test dependency).
- `low-bandwidth-matrix.md` (Q5) — 1,301 KB downloaded for the end-to-end journey at 500 kbps / 400 ms RTT, measured 2026-12-04; the source of the bandwidth volume above.
