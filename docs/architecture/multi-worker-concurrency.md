# Design note: write safety with more than one worker

**Status:** proposal, **not implemented**. Nothing here changes behaviour. The pilot
runs one worker, and this note exists so the work is already thought through
when a second worker or instance is planned (a trigger listed in
[`../planning/v1-checklist.md`](../planning/v1-checklist.md) item 57 and
[`../planning/build-masterplan.md`](../planning/build-masterplan.md)).

## 1. What protects writes today

`backend/docker-entrypoint.sh` pins `uvicorn --workers 1`. Under that, the
in-process `KeyedLocks` registry (`backend/app/core/locks.py`) serialises every
handler that reads a row, edits part of it in Python and writes the whole value
back. The lock is held from the read to the commit, so an overlapping request
reads what the first one committed.

| Lock key | Taken by | What it protects |
|---|---|---|
| `("draft", id)` | every draft-changing route (`_locked_draft` in `applications/routes.py`) | a draft's `values` and `document_links` JSON, written back whole |
| `("profile", user_id)` | profile routes through `ProfileWrite` (`api/deps.py`): promote, confirm, correct, reject, delete | status decisions and `correction_history` on a profile value |
| `("account", user_id)` | consent grant and withdraw through `AccountWrite`; account deletion | one withdrawal timestamp and one audit row; deleting an account twice |
| `("case", id)` | locker events, case delete (`locker/routes.py`) | progress that only moves forward |
| `("session", token hash)` | logout | one sign-out audit row per session |
| several keys at once (`hold_many`, sorted order) | erase every draft, erase every case | an edit cannot commit into a row a bulk erase is about to delete |

Thirteen tests in `backend/tests/integration/test_concurrent_writes.py` drive
overlapping requests at these routes. Vault routes (upload, retry, delete) are
not locked.

The module's own docstring states the limit: this is an in-process guarantee. A
second worker (or a second container) has its own empty lock table, so two
requests for the same row on different workers would race exactly as they did
before the locks existed. The checks must not be read as covering that shape.

## 2. Other per-process state that has the same limit

Not a write race, but it breaks the same way when a second worker appears:

| State | Where | Needed for more than one worker |
|---|---|---|
| Rate-limit counters | `memory://` (`core/rate_limit.py`, `rate_limit_storage_uri`) | a shared store; Redis is declared as an extra and runs in the stack, unused by the limiter (item 57) |
| Pending passkey challenges | `_pending_challenges` dict, capped at 10,000 (`identity/webauthn.py`) | a begin on one worker and a finish on another would fail; store challenges in the database or Redis with an expiry |
| PDF parse deadline | per request, child process per parse | nothing: a worker's own child process is already per worker |

## 3. Choices for the database to carry the guarantee

The write patterns fall into three kinds, and each has a smaller tool than a
general lock.

**A. State transitions with a condition** (withdraw consent, log out, move a case
forward, delete an account). Replace "read, compare in Python, write" with one
statement that carries the condition and check the row count:
`UPDATE consent_records SET withdrawn_at = :now WHERE id = :id AND withdrawn_at IS NULL`;
`UPDATE sessions SET revoked_at = :now WHERE token_hash = :h AND revoked_at IS NULL`.
Zero rows means someone else already did it, so write no audit row. Needs no lock
and no schema change. Progress "only moves forward" becomes a `WHERE <rank of status> < :new` (the rank expression is illustrative).

**B. Whole-JSON read-modify-write** (a draft's `values` and `document_links`, a
profile value's `correction_history`). Two options:

1. *Row lock.* `SELECT ... FOR UPDATE` on the row at the start of the handler,
   then the same code as today. The second request waits for the first to commit
   and reads its result. Smallest change to the handlers (the lock helper
   becomes "load this row for update"), no new column, no user-visible error.
   PostgreSQL only: SQLite has no row locks, and under SQLite the write lock is
   already database-wide, so the development and test database keep working as
   they do now.
2. *Version column.* Add an integer `version` to the row; every update is
   `... WHERE id = :id AND version = :seen` and bumps it. A zero-row update
   means "changed underneath you". The handler can retry the read-modify-write
   itself (invisible to the citizen) or return `409`. Works on both databases
   and needs no held lock, but it means a migration for each table and a retry
   loop in each handler.

**C. Create-if-absent** (promoting a value that does not exist yet). The unique
constraint on `(user_id, field_key)` already exists; handle the conflict by
re-reading and taking the update path instead of failing.

**Bulk erase against edits.** A bulk delete takes `FOR UPDATE` on the rows it is
about to remove (in primary-key order, so two erasers cannot deadlock), or deletes
by `WHERE user_id = :u` and lets a concurrent edit find zero rows and return 404,
which is what the 13 tests already require ("never errors").

One option is **not** a drop-in: a PostgreSQL advisory lock keyed on the same
tuples. It would keep the handler shape, but it is only released with the
transaction that took it, and today the lock is taken in a dependency or helper
that runs before the handler's session reads. It would work only if the lock
call moved into the handler's own transaction. It also has no SQLite equivalent.

## 4. Recommendation (mine, not a decision)

- **A** wherever the logic is a transition: consent withdrawal, logout, account
  deletion, case progress. These are the simplest and carry no user-visible change.
- **B1 (row lock)** for drafts, profile values and cases. It keeps the handler
  code the same, makes a second tab wait for milliseconds rather than fail, and
  adds no column. Choose **B2** instead only if a long edit should be told "this
  changed, reload" rather than silently merged on top; that is a product
  question, not a technical one.
- **C** for promotion.
- Keep `mutation_locks` in place in addition during the transition. A process-local
  lock in front of a database lock is redundant, not wrong, and keeps the single
  worker's behaviour identical until the database path has proved itself.

What the citizen would notice: nothing under A and B1 beyond an occasional
request that takes a few milliseconds longer when two overlap. Under B2, a second
tab saving over a changed draft may be told to reload.

## 5. How to prove it before relying on it

1. **Measure first.** Run `test_concurrent_writes.py` against PostgreSQL with
   `mutation_locks` replaced by a no-op. The tests that fail show which routes
   truly need database protection; any that still pass are protected by
   something already (a unique constraint, an idempotent write), and need no
   change. Do this before writing any of the above: it turns "all of them" into a
   list.
2. **Two sessions, not two tasks.** For each protected route, an overlap test
   that uses two separate database sessions with a barrier between the read and
   the write, so the interleaving that loses an update is forced rather than
   hoped for. The existing tests already force interleaving inside one process;
   these must hold with the in-process lock disabled.
3. **Run it in the existing `backend-postgres` CI job**, which is where row-lock
   behaviour is real. SQLite runs keep the in-process path.
4. **Preflight and entrypoint.** `docker-entrypoint.sh` stays at `--workers 1`
   and `pilot_preflight.py` keeps recording that the worker count is not
   measured, until steps 1 to 3 are green. Raising the count is the last step,
   together with the shared rate-limit store and the passkey-challenge store (§2).

## 6. What this note does not decide

- Whether more than one worker is needed at all. The pilot is a supervised,
  single-user-at-a-time shape; a second worker is a capacity or availability
  decision, and an availability gain from a second *instance* also needs the
  blob store off local disk (object storage is deferred, `wp8-pilot-readiness.md` gap 2).
- Async job workers for document parsing. The parse already runs in a killable
  child process per request; a queue is a separate design.
- Any change before a second worker is planned. Until then the in-process locks,
  the 13 tests and the entrypoint pin are the supported shape.
