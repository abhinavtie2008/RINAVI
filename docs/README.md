# docs

Two kinds of content live in this folder.

**Project documents**: `architecture/`, `compliance/`, `development/`, `discovery/`, `evaluation/`, `handbook/`, `planning/`, `product/` and `services/`. Start with [`product/feature-status.md`](product/feature-status.md) for what is built and [`development/definition-of-done.md`](development/definition-of-done.md) for when a change is finished.

For the forward-looking build sequence, see [`planning/build-masterplan.md`](planning/build-masterplan.md) and the scoped [`planning/v1-execution-plan.md`](planning/v1-execution-plan.md) (engineering/operations plan; G1 and G2 are excluded). The older [`planning/v1-checklist.md`](planning/v1-checklist.md) is a detailed historical snapshot; refresh its statuses before using it as a live tracker. `compliance/wp8-pilot-readiness.md` remains authoritative for compliance gates.

**A static demo of the web UI**: the `*.html` pages and `assets/`. It is a second,
browser-only implementation of the citizen flow (consent, vault, profile, applications,
locker, packet) for GitHub Pages. There is no server and no build step. Everything a
visitor adds stays in their own `localStorage`, and it is meant for synthetic data only.
It is not the product; `apps/web` is. What it stores and what the host can see are
recorded in `compliance/data-map.md` §10.

## Run the demo locally

```bash
python3 -m http.server -d docs 8000   # then open http://localhost:8000/
```

## Keep it in step with the code

The demo copies or ports three things. `scripts/check_demo_sync.mjs` runs in CI and in
`scripts/check.sh`, and fails when they drift.

| Demo file | Mirrors |
|---|---|
| `assets/js/pack.js` (service and pack data) | `catalog/services/**/service.json` and `versions/<latest>/service_pack.json`, copied exactly |
| `assets/js/extract.js` (extraction rules) | `backend/app/modules/documents/extraction.py`, a hand port checked against it on a set of fixtures |
| `assets/js/core.js` (consent, drafts, locker) | the backend modules, mirrored by hand and **not** checked by the script |

When the check fails, update the demo file it names. When you change `core.js`, read the
matching backend route first: for example, completing a draft requires both
`applications.preparation` and `locker.tracking`, and promoting a document requires
both `profile.storage` and `documents.processing`; the demo does the same.

## Publishing with GitHub Pages

Every link in the demo is relative, so it works wherever the folder is served.

**The live site is published from `main` and `/docs`**, which makes the demo the site's home
page at `https://<owner>.github.io/RINAVI/`. Under that setting `404.html` and `.nojekyll`
apply, because GitHub only reads them from the folder it publishes.

Building from `main` and the repository root is the other arrangement: the demo would live at
`/RINAVI/docs/` and the README would be the home page, but the two files would be ignored.

If the setting is ever changed, update this paragraph in the same commit — a reader cannot tell
from the repository which arrangement is live, and the URLs differ.

## Fonts

Bricolage Grotesque and Hanken Grotesk are bundled in `assets/fonts/` as Latin subsets,
so pages make no third-party requests. Both are licensed under the SIL Open Font
License 1.1; the licence texts sit next to the files.
