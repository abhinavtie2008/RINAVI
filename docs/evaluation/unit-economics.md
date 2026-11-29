# Unit economics — D1 hosting ladder rungs 2–4 (Q7)

**Status:** prepared 2026-11-29 against `main` @ `b82ff70`.
**Scope:** cost per 25–30 minute remote supervised pilot session across rungs 2, 3, and 4 of [ADR-0004](../architecture/decisions/0004-pilot-hosting-ladder.md). **No pricing recommendation** is made here.

> Every input below is labelled **`measured`** (directly observed in repo/tooling) or **`assumed`** / **`UNKNOWN`** (not yet run or quoted). Per rule 6, no unmeasured cost is presented as a measured number.

---

## 1. Per-session cost formula

$$\text{Cost per session} = \frac{\text{Fixed monthly infra} + \text{Fixed monthly tooling}}{\text{Sessions per month}} + \text{Variable compute/egress} + \text{Variable AI/OCR} + \text{Operator time cost}$$

In V1 (`v1-checklist.md` item 55 and `wp8-pilot-readiness.md` ledger item 8):
- **Variable AI / OCR / third-party API spend = `₹0` (`measured` by code inspection):** extraction is deterministic regex/rules (`backend/app/modules/documents/extraction.py`), images park as `needs_attention`, and there is no outbound HTTP client, LLM SDK, email provider, or SMS/OTP gateway in `backend/pyproject.toml`.

---

## 2. Inputs by D1 hosting rung

### Rung 2 — Cloudflare Tunnel on operator machine (Pilot target)

| Cost component | Amount | Basis | Notes |
|---|---|---|---|
| Cloudflare Tunnel (`cloudflared` quick/named tunnel) | `₹0 / month` | `measured` (`ADR-0004`) | Free tier; operator machine hosts Docker Compose during sessions |
| Compute / DB / storage | `₹0` incremental | `measured` (`ADR-0004`) | Runs on existing operator laptop (`postgres:16`, `redis:7`, local disk) |
| AI / OCR / SMS / email | `₹0 / session` | `measured` (codebase) | No external APIs |
| Bandwidth / egress | `UNKNOWN` | — | Depends on Q5 measured page weight × session count on operator broadband |
| Operator + support labour | `UNKNOWN` | — | ~25–30 min session + T−30m setup + T+0 wipe + T+2h note coding (`pilot-runbook.md` §4); hourly rate not set (`assumed` pilot overhead) |
| **Infra cost per session** | **`₹0`** | `measured` (`ADR-0004`) | Excludes operator device depreciation, electricity, and human time |

### Rung 3 — Oracle Cloud Always Free VM (India: Mumbai/Hyderabad)

| Cost component | Amount | Basis | Notes |
|---|---|---|---|
| Always Free ARM VM + block storage + reverse proxy | `₹0 / month` | `measured` (`ADR-0004`) | Subject to card verification, ARM capacity availability, and idle reclamation caveats |
| Domain / DNS (if named hostname used instead of tunnel) | `UNKNOWN` | `assumed` (~₹800–1,200/yr if purchased) | Optional if Cloudflare Tunnel continues over free/existing domain |
| AI / OCR / SMS / email | `₹0 / session` | `measured` (codebase) | Unchanged in V1 |
| Egress | `₹0` within free tier | `assumed` | Needs Q5 measured KB/session × monthly sessions vs Oracle free egress allowance (10 TB/month) |
| **Infra cost per session (at 20 sessions/mo)** | **`₹0`** (excl. optional domain) | `assumed` / `ADR-0004` | Domain amortized over 20 sessions/mo = `UNKNOWN` until domain choice is made |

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

## 3. Sensitivity template (to fill after Q5 + Phase A)

Once Q5 measures `MB_per_session` and Phase A measures `sessions_per_month` and `operator_minutes_per_session`, evaluate Rung 4 with:

$$\text{Rung 4 infra cost per session} = \frac{\text{Monthly\_Compute} + \text{Monthly\_DB} + \text{Monthly\_Storage\_KMS}}{\text{Sessions\_per\_Month}} + (\text{Pages\_per\_Session} \times \text{OCR\_Cost\_per\_Page})$$

All monetary inputs for Rung 4 remain **`UNKNOWN`** until hosting, processor selection, and OCR scope decisions are made by the owner after the pilot.
