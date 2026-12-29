"""Serialise writers that share a key, inside one process.

Several handlers read a row, change part of it in Python and write the whole
value back (a draft's JSON fields and evidence links, a profile value and its
correction history, a case's progress, a consent record). Two requests for the
same row that overlap each read the same starting value, and the later commit
silently replaces the earlier one. Holding a lock for the key from the read to
the commit makes the second request read what the first one wrote.

This is an in-process guarantee. The pilot runs one worker (docker-entrypoint
pins ``--workers 1``), which is what it covers. A second worker or instance
would need the same guarantee from the database (a version column or row
locks), and the check that plans for more workers must add it first.
"""

import asyncio
from collections.abc import AsyncIterator, Hashable, Iterable
from contextlib import AsyncExitStack, asynccontextmanager


class _Entry:
    __slots__ = ("lock", "users")

    def __init__(self) -> None:
        self.lock = asyncio.Lock()
        self.users = 0  # holders plus waiters


class KeyedLocks:
    """One asyncio lock per key, created on demand and dropped when idle."""

    def __init__(self) -> None:
        self._entries: dict[Hashable, _Entry] = {}

    @asynccontextmanager
    async def hold(self, key: Hashable) -> AsyncIterator[None]:
        entry = self._entries.get(key)
        if entry is None:
            entry = self._entries[key] = _Entry()
        entry.users += 1
        try:
            async with entry.lock:
                yield
        finally:
            entry.users -= 1
            if entry.users == 0 and self._entries.get(key) is entry:
                del self._entries[key]

    @asynccontextmanager
    async def hold_many(self, keys: Iterable[Hashable]) -> AsyncIterator[None]:
        """Hold several keys at once, taken in a fixed order.

        Used by the bulk erase routes, which must keep an edit from committing
        into a row they are about to delete. Two callers take the same keys in
        the same order, so neither can wait for a key the other is holding; a
        single-key caller never waits for a second lock at all.
        """
        ordered = sorted({key for key in keys}, key=repr)
        async with AsyncExitStack() as stack:
            for key in ordered:
                await stack.enter_async_context(self.hold(key))
            yield

    def __len__(self) -> int:
        return len(self._entries)


# One registry for the whole app. Keys are tuples such as ("draft", draft_id).
mutation_locks = KeyedLocks()
