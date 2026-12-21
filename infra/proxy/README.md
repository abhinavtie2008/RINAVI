# Reverse proxy: rung 3 and local-only HTTPS (prepared, not deployed)

This directory holds two Caddyfiles. `Caddyfile` is rung 3 (a public hostname); the
first half of this page is about it. `Caddyfile.local` is the **local-only HTTPS**
config for one operator machine, with nothing internet-reachable; it is described in
[Local-only HTTPS](#local-only-https) below and needs no host, no domain and no gate.

ADR-0004's third rung puts the compose stack on an always-on VM behind a reverse
proxy whose read and send timeouts are at least as long as the web client's. This
directory is that proxy as code, so the choice is made and reviewable before any
host exists. **Nothing in the repo starts it, and it must not be started before
legal item 83 signs off** (ADR-0004: nothing internet-reachable until then).
Writing it exposes nothing.

## What it does

One public origin in front of both services. `/api/*` goes to the backend, everything
else to the web app, so the session cookie (`SameSite=lax`) is same-site and no CORS
is involved. Set `NEXT_PUBLIC_API_URL` to the site's own `https://` origin when
building the web image: it is baked in at build time and is also in the CSP.

| Concern | Setting | Why |
|---|---|---|
| API and web upstream | 35 s to first byte and per read or write | Above the client's 30 s request timeout and the backend's 30 s PDF parse limit |
| Upload upstream (`POST /api/v1/vault/documents`) | 125 s | Above the client's 120 s upload timeout |
| Client side | `read_body` 120 s, `write` 130 s | A 10 MiB upload on a slow link; `write` includes waiting for the backend |
| Body size | 11 MiB on upload, 1 MiB elsewhere | The 10 MiB file cap plus multipart framing |
| Client address | `X-Forwarded-For` is *set* to the peer address, not appended | `RINAVI_TRUST_PROXY_HEADERS=true` is only safe if the proxy overwrites it |
| Closed paths | `/docs`, `/redoc`, `/openapi.json`, `/api/v1/auth/dev-signin` answer 404 | Already closed by `RINAVI_ENVIRONMENT=production`; refused here too |
| Logs | JSON to stdout, `Cookie`, `Authorization` and `Set-Cookie` removed | Invite tokens are in the URL fragment, which browsers do not send |
| Certificates | Caddy obtains and renews them (Let's Encrypt) | Needs a public hostname and ports 80 and 443 |

## Keeping it honest

`scripts/check_proxy_config.py` (which holds both Caddyfiles to the same numbers) reads the client's timeouts from `apps/web/src/lib/api.ts`,
the upload cap from `backend/app/modules/vault/validation.py` and the parse limit from
`documents/extraction.py`, and fails if the Caddyfile would give up first, refuse a
legal upload, accept a large body on the API or web routes, stop overwriting
`X-Forwarded-For`, or stop refusing the closed paths (a `handle @closed` block ahead of
the other `handle`s: a bare `respond` is ordered after every `handle` in Caddy and never
runs, which the earlier version of both files did not know). CI runs it, validates the Caddyfile
with `caddy validate`, and checks that the overlay composes; it also fails if a workflow
or the demo compose would start the proxy. If you change a client
timeout, the upload cap or the parse limit, the check tells you which proxy number to move.

## Bringing it up (when the gates allow it)

```sh
cd infra/compose
RINAVI_SITE_ADDRESS=pilot.example.in RINAVI_ACME_EMAIL=ops@example.in \
  docker compose -f compose.yaml -f compose.proxy.yaml up -d proxy
```

Before that, on the host: the production settings from the pilot runbook (§2/§3),
the backend and web ports not published beyond the host (the demo compose binds them
to `127.0.0.1`), a DNS record for the hostname, and firewall rules for 80 and 443 only.
The overlay assumes the services are named `backend` and `web`.

## Not decided here

Caddy rather than nginx: automatic certificates and fewer moving parts for a two-person
project. Rate limiting stays in the app (`RINAVI_RATE_LIMIT_*`); the proxy adds none.

## Local-only HTTPS

Phase A runs on one operator-controlled machine with no internet-facing deployment. The
pilot backend still insists on its production posture (secure cookies, an `https` origin,
a WebAuthn RP ID that matches it), so even a local run needs a real https origin.
`compose.local-https.yaml` + `Caddyfile.local` provide it without anything leaving the
machine.

| Concern | Setting |
|---|---|
| Origin | `https://rinavi.localhost:8443`, fixed (not configurable) in the overlay, the example env file and the checker |
| Published ports | `127.0.0.1:8443` on the proxy and nothing else: no 80, no 443, no `0.0.0.0`. The backend, web, PostgreSQL and Redis publish no port at all, so the proxy is the only way in |
| Certificate | Caddy's built-in local CA (`tls internal`), for `rinavi.localhost` only. No ACME, no Let's Encrypt, no public DNS |
| Proxy headers | `RINAVI_TRUST_PROXY_HEADERS=true`, which is safe here because the proxy is the sole way in and overwrites `X-Forwarded-For` |
| Caddy admin API | Off |
| HTTP/3 | Off (`protocols h1 h2`): no UDP listener, no `Alt-Svc` |
| HSTS | The proxy adds none; the web app and the backend send their own (`max-age=31536000; includeSubDomains`), so a browser will remember `rinavi.localhost` as https-only until you clear it (see the end of the next section) |
| Certificate lifetime | Caddy's local CA issues short-lived leaf certificates (12 hours when checked) and renews them while the proxy runs, so leave the proxy running; the root you trust lasts years |
| Routes, caps, timeouts, closed paths | Identical to the rung-3 file; `scripts/check_proxy_config.py` holds both to the same numbers |

`rinavi.localhost` rather than `localhost`: the session cookie and the passkey are then
scoped to this app and not shared with whatever else runs on `localhost`. Chrome, Edge and
Firefox resolve any `*.localhost` name to the loopback address themselves (Chrome checked
with no hosts-file entry). Other tools may not: recent curl does, but Python and Node
(`getaddrinfo` / `dns.lookup`) did not on the Ubuntu 24.04 machine used for testing, and
Safari has not been checked. For those, add `127.0.0.1 rinavi.localhost` to the hosts file.

### Bringing it up

```sh
cd infra/compose
cp .env.local-https.example .env.local-https     # fill POSTGRES_PASSWORD and RINAVI_STORAGE_KEY_FILE
docker compose --env-file .env.local-https \
  -f compose.pilot.yaml -f compose.local-https.yaml up --build -d --wait
```

The two secrets are the same as for `compose.pilot.yaml` (see `.env.pilot.example`). The
five origin values in `.env.local-https.example` are required by the base file but pinned
by the overlay, so leave them as they are. The web image bakes the origin in at build
time, which is why `--build` is there on the first run.

### Trusting the local CA (once, on this machine only)

The browser will refuse the certificate until the machine trusts Caddy's local root.
Copy it out of the proxy's data volume:

```sh
docker compose --env-file .env.local-https \
  -f compose.pilot.yaml -f compose.local-https.yaml \
  cp proxy:/data/caddy/pki/authorities/local/root.crt ./rinavi-local-root.crt
```

Then trust `rinavi-local-root.crt` where your browser looks for it:

- **Chrome, Chromium and Edge on Linux** read the per-user NSS database, not the system
  store (needs `certutil`, package `libnss3-tools`). Verified on Ubuntu 24.04 with Chrome 158:
  `certutil -d sql:$HOME/.pki/nssdb -A -t "C,," -n "RINAVI local CA" -i rinavi-local-root.crt`.
  Removal: `certutil -d sql:$HOME/.pki/nssdb -D -n "RINAVI local CA"`.
  Adding the file to `/usr/local/share/ca-certificates` and running `update-ca-certificates`
  does **not** make Chrome trust it (tested); that only covers curl, Python and similar tools.
- **Firefox** keeps its own store: Settings, Privacy and Security, View Certificates,
  Authorities, Import. Not tested.
- **macOS** (Keychain Access, set the root to "Always Trust") and **Windows** (the
  Trusted Root Certification Authorities store) are standard procedures and were not tested.

Take care with two things:

- The CA's **private key** is in the `caddy_local_data` volume. Anyone holding it can mint a
  certificate this machine trusts for any name, so keep that volume on this machine, never
  copy `intermediate.key` or `root.key` anywhere, and trust only the public `root.crt`.
- Caddy is configured with `skip_install_trust`, so it never edits a trust store itself.
  Trusting the root is a deliberate step you take, and one you undo. (Caddy run without that
  setting installs its root into every store it can reach, which is how a throwaway test CA
  ended up in a sandbox's trust stores during testing.)

When the pilot ends: remove the root from the trust store (commands above), clear the
remembered HSTS entry for `rinavi.localhost` (Chrome: `chrome://net-internals/#hsts`, "Delete
domain security policies"), then
`docker compose --env-file .env.local-https -f compose.pilot.yaml -f compose.local-https.yaml down -v`
(which also wipes the vault and the database, per the runbook's close-out) and delete
`rinavi-local-root.crt`.

### Probing it

`scripts/pilot_closed_shape.py https://rinavi.localhost:8443` checks the closed shape. Python
does not resolve `*.localhost` on its own, so it needs the hosts-file line above, and it needs
the root certificate:
`SSL_CERT_FILE=./rinavi-local-root.crt python3 scripts/pilot_closed_shape.py https://rinavi.localhost:8443`.

### What this does not settle

- It does not make ADR-0004 or the runbook's gates say "local-only": they still describe
  rung 2 (a Cloudflare Tunnel). Reconciling those with the phase A decision is the
  owner's, and this change touches no ADR or compliance document.
- It does not decide where a participant sits (reviewer brief D-2 / R2): a participant on
  another machine cannot reach a loopback-only port, by design.
- The containers themselves have not been started: the compose files were only resolved. The
  pull request lists what was run natively (real Caddy, backend, web build, PostgreSQL and
  headless Chrome) and what was not.
