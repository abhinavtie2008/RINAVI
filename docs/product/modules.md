# Module registry

The modules of RINAVI, what state each is in, and what each depends on. Built
modules are the backend packages under `backend/app/modules`; the future tracks are
directions, not code.

Status words are defined in [`feature-status.md`](feature-status.md).

## Built: the V1 modules

V1 is a modular monolith ([ADR-0001](../architecture/decisions/0001-modular-monolith.md)).
[ADR-0003](../architecture/decisions/0003-v1-module-scope.md) fixes the nine
modules V1 ships; the `retention` package was added later for the cleanup runner.

| Module | Responsibility | Imports from |
|---|---|---|
| `identity` | Sign-in, passkeys, sessions, pilot invites, account wipe | `applications`, `audit`, `consent`, `documents`, `locker`, `profile`, `vault` |
| `consent` | Purpose-scoped permissions and their withdrawal | `audit`, `identity` |
| `vault` | Stored files, AES-GCM encrypted when a storage key is configured | `audit`, `documents`, `identity`, `profile` |
| `documents` | Upload processing and deterministic extraction | `identity`, `vault` |
| `profile` | Reviewed, source-linked values | `audit`, `documents`, `identity`, `vault` |
| `catalog` | Versioned service packs and form templates | `documents` |
| `applications` | Drafts, checks and the copy-ready packet | `audit`, `catalog`, `identity`, `locker`, `profile`, `vault` |
| `locker` | Frozen packets and case tracking | `applications`, `audit`, `catalog`, `identity`, `vault` |
| `audit` | Redacted activity record | `identity` |
| `retention` | Clean-up of expired sessions, invites and orphaned files | `audit`, `identity`, `vault` |

The last column lists the other modules each one imports, read from the
`import` statements on 2026-12-12 (it is not enforced by any tool). It shows
that the boundaries are looser than the table above suggests: `identity` imports
most modules because account wipe has to reach everything, and some pairs import
each other (`identity` and `consent`, `applications` and `locker`, `vault` and
`documents`). Before a future module is added, deciding which of these
couplings to keep is part of the architecture work, not a detail.

## Planned tracks: not built

The project's product direction names further tracks. The repository's planning
documents cover some of them; others exist only in the owner's roadmap so far and
need a written proposal before work starts. A `module:*` label on an issue marks
which track it belongs to; it does not mean the module exists.

| Track | In this repository | State | Gate before any live use |
|---|---|---|---|
| Companion (guided fill in the browser) | Checklist item 87: restricted Manifest V3 extension with one permitted portal adapter | Planned | Approved [portal permission register](../compliance/portal-permission-register.md), a security review, and the legal review; live portal interaction and autofill stay out until then |
| Resolve (errors, rejections, grievances) | Checklist item 88 and [`../services/error-taxonomy.md`](../services/error-taxonomy.md) | Planned, advisory only | Post-pilot |
| Intelligence Engine (service knowledge, sources, validation) | Partly foreshadowed by the service-pack schema ([ADR-0005](../architecture/decisions/0005-service-pack-schema.md)); no separate plan | Planned | Needs its own proposal |
| Professional (multi-client work for operators) | Not in the planning documents | Planned | Needs its own proposal, roles and audit design |
| ReadyQueue (appointment readiness) | Not in the planning documents | Planned | Needs its own proposal and authorised provider integrations |

Order and dates are not promised. The forward sequence the repository commits to
is the [build masterplan](../planning/build-masterplan.md), which puts quality and a
controlled synthetic pilot ahead of new product tracks.
