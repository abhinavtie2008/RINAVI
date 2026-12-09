# Reverse proxy for rung 3 (prepared, not deployed)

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

`scripts/check_proxy_config.py` reads the client's timeouts from `apps/web/src/lib/api.ts`,
the upload cap from `backend/app/modules/vault/validation.py` and the parse limit from
`documents/extraction.py`, and fails if the Caddyfile would give up first, refuse a
legal upload, accept a large body on the API or web routes, stop overwriting
`X-Forwarded-For`, or stop refusing the closed paths. CI runs it, validates the Caddyfile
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
