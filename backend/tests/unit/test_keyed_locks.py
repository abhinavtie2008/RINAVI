import asyncio

import pytest

from app.core.locks import KeyedLocks


async def test_holders_of_the_same_key_run_one_at_a_time() -> None:
    locks = KeyedLocks()
    running = 0
    peak = 0

    async def work() -> None:
        nonlocal running, peak
        async with locks.hold(("draft", 1)):
            running += 1
            peak = max(peak, running)
            await asyncio.sleep(0.01)
            running -= 1

    await asyncio.gather(*(work() for _ in range(6)))

    assert peak == 1


async def test_the_second_holder_sees_what_the_first_wrote() -> None:
    locks = KeyedLocks()
    value = {"n": 0}

    async def read_modify_write() -> None:
        async with locks.hold("row"):
            seen = value["n"]
            await asyncio.sleep(0)  # yield, as a database call would
            value["n"] = seen + 1

    await asyncio.gather(*(read_modify_write() for _ in range(10)))

    assert value["n"] == 10


async def test_without_the_lock_the_same_updates_are_lost() -> None:
    # The control for the test above: it is the lock that makes it pass.
    value = {"n": 0}

    async def read_modify_write() -> None:
        seen = value["n"]
        await asyncio.sleep(0)
        value["n"] = seen + 1

    await asyncio.gather(*(read_modify_write() for _ in range(10)))

    assert value["n"] < 10


async def test_different_keys_do_not_wait_for_each_other() -> None:
    locks = KeyedLocks()
    order: list[str] = []
    release = asyncio.Event()

    async def slow() -> None:
        async with locks.hold("a"):
            order.append("a-in")
            await release.wait()
            order.append("a-out")

    async def other() -> None:
        async with locks.hold("b"):
            order.append("b")
            release.set()

    await asyncio.gather(slow(), other())

    assert order == ["a-in", "b", "a-out"]


async def test_a_failing_holder_releases_the_lock() -> None:
    locks = KeyedLocks()

    with pytest.raises(RuntimeError):
        async with locks.hold("k"):
            raise RuntimeError("boom")

    async with asyncio.timeout(1):
        async with locks.hold("k"):
            pass


async def test_idle_keys_are_forgotten() -> None:
    locks = KeyedLocks()

    async with locks.hold("k"):
        assert len(locks) == 1

    assert len(locks) == 0


async def test_a_cancelled_waiter_does_not_leak_or_block() -> None:
    locks = KeyedLocks()
    started = asyncio.Event()
    release = asyncio.Event()

    async def holder() -> None:
        async with locks.hold("k"):
            started.set()
            await release.wait()

    first = asyncio.create_task(holder())
    await started.wait()
    waiter = asyncio.create_task(holder())
    await asyncio.sleep(0)
    waiter.cancel()
    with pytest.raises(asyncio.CancelledError):
        await waiter
    release.set()
    await first

    assert len(locks) == 0
    async with asyncio.timeout(1):
        async with locks.hold("k"):
            pass
