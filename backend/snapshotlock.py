"""Lets a backup freeze the store between two changes, never inside one.

One change can touch more than one thing: a move writes the index and then the comments' file, so a file system snapshot taken in
between would have comments under a name that is gone. Every request that may change something therefore holds a shared lock on
<state>/snapshot.lock until its work is done. A backup takes that lock exclusively, which waits for what is under way and holds back
what comes after, makes its snapshot and lets go (docs/storage.md). The lock is the kernel's (flock), so one whose holder died
is free. Nothing waits for it longer than WAIT_SECONDS: writing goes on without it rather than not at all.
"""
from __future__ import annotations

import asyncio
import contextlib
import fcntl
import logging
import os
import time

import siteconfig

log = logging.getLogger("writer.snapshotlock")
LOCK = siteconfig.STATE_DIR / "snapshot.lock"
WAIT_SECONDS, STEP_SECONDS = 15, 0.02
READS = {"GET", "HEAD", "OPTIONS"}


async def _shared() -> int | None:
    """The lock, as an open file, or None where it cannot be had."""
    try:
        LOCK.parent.mkdir(parents=True, exist_ok=True)
        fd = os.open(LOCK, os.O_RDWR | os.O_CREAT | os.O_CLOEXEC, 0o600)
    except OSError as e:
        log.warning("no snapshot lock (%s)", e)
        return None
    until = time.monotonic() + WAIT_SECONDS
    try:
        while True:
            try:
                fcntl.flock(fd, fcntl.LOCK_SH | fcntl.LOCK_NB)
                return fd
            except BlockingIOError:
                if time.monotonic() > until:
                    log.warning("the snapshot lock was held for %s s: going on without it", WAIT_SECONDS)
                    os.close(fd)
                    return None
                await asyncio.sleep(STEP_SECONDS)
    except BaseException:      # the request was given up while it waited
        os.close(fd)
        raise


@contextlib.asynccontextmanager
async def shared():
    """For a change that no request makes, such as the server storing an open document by itself."""
    fd = await _shared()
    try:
        yield
    finally:
        if fd is not None:
            os.close(fd)


class Middleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope["method"] in READS:
            return await self.app(scope, receive, send)
        fd = await _shared()

        def release():
            nonlocal fd
            if fd is not None:
                os.close(fd)
                fd = None

        async def sending(message):
            if message["type"] == "http.response.start":      # the work is done; an answer may be read slowly, or be a stream
                release()
            await send(message)

        try:
            await self.app(scope, receive, sending)
        finally:
            release()
