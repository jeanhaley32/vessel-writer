"""Real shells inside lesson sandboxes, carried over SSE and POST.

An item in a lesson can open a shell into a container: `podman exec -it`
running on a pseudo-terminal this process owns. Output goes to the page over
SSE and keystrokes come back over POST, so the shell sits behind the same
login middleware as every other route. (That middleware passes websockets
through unauthenticated, which is why this does not use one.)

Only sandbox containers are reachable: names starting `lesson-`, plus any in
LESSONS_SHELL_ALLOW (comma separated, default `kali-ctf`). The shell runs as
this user's rootless podman, never as root on the host.

Lifetime is bounded so nothing accumulates. A shell starts when its pane first
connects, is killed when its panel goes away or the session ends, and is
reaped after LESSONS_SHELL_IDLE_S with no viewer. Scrollback is a capped
buffer, each viewer's queue is bounded, and a viewer that cannot keep up is
dropped (its browser reconnects and is sent the scrollback) rather than
letting output pile up in memory.

What happens in the shell is part of the lesson record: output is stripped of
terminal control sequences and coalesced into `shell` events, and a short
digest of each command's output is handed to the assistant once the shell
goes quiet, so it can narrate what the player just did.
"""
from __future__ import annotations

import asyncio
import base64
import fcntl
import logging
import os
import re
import signal
import struct
import subprocess
import termios
from typing import Callable

log = logging.getLogger("vessel-writer.lessonshell")

ALLOW = {n.strip() for n in os.environ.get("LESSONS_SHELL_ALLOW", "kali-ctf").split(",") if n.strip()}
SANDBOX = re.compile(r"lesson-[a-z0-9][a-z0-9_.-]{0,40}")
IDLE_S = float(os.environ.get("LESSONS_SHELL_IDLE_S", "600"))
SCROLLBACK = 64 * 1024
RECORD_FLUSH_S = 2.0
RECORD_CHUNK = 4000
DIGEST_QUIET_S = 2.5
DIGEST_CAP = 1500
VIEWER_QUEUE = 512

_ANSI = re.compile(r"\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]|\r")


def plain(text: str) -> str:
    return _ANSI.sub("", text)


def allowed(container: str) -> bool:
    return container in ALLOW or bool(SANDBOX.fullmatch(container))


class Shell:
    """One pty-backed `podman exec` into a sandbox, shared by its viewers."""

    def __init__(self, panel: str, container: str, user: str, cwd: str, command: list[str],
                 record: Callable[[str, str], None], digest: Callable[[str], None]):
        self.panel, self.container, self.user, self.cwd = panel, container, user, cwd
        self.command = command
        self._record, self._digest = record, digest
        self.viewers: set[asyncio.Queue] = set()
        self._fd: int | None = None
        self._proc: subprocess.Popen | None = None
        self._scroll = bytearray()
        self._rec_buf: list[str] = []
        self._rec_len = 0
        self._rec_timer: asyncio.TimerHandle | None = None
        self._dig_buf: list[str] = []
        self._dig_len = 0
        self._dig_armed = False
        self._dig_timer: asyncio.TimerHandle | None = None
        self._idle_timer: asyncio.TimerHandle | None = None
        self._size = (24, 80)

    @property
    def alive(self) -> bool:
        return self._proc is not None and self._proc.poll() is None

    async def ensure(self) -> None:
        if self.alive:
            return
        self._teardown()
        exists = await asyncio.create_subprocess_exec(
            "podman", "container", "exists", self.container,
            stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL)
        if await exists.wait() != 0:
            raise LookupError(f"sandbox container {self.container!r} does not exist")
        argv = ["setsid", "--ctty", "podman", "exec", "-it", "-e", "TERM=xterm-256color"]
        if self.user:
            argv += ["--user", self.user]
        if self.cwd:
            argv += ["--workdir", self.cwd]
        argv += [self.container, *self.command]
        master, slave = os.openpty()
        try:
            self._resize_fd(master)
            # setsid makes the new session and takes the pty as its controlling
            # terminal, then execs podman in place. (Started as a group leader
            # it would fork and exit instead, so Popen must not make one.)
            self._proc = subprocess.Popen(argv, stdin=slave, stdout=slave, stderr=slave, close_fds=True)
        except OSError:
            os.close(master)
            raise
        finally:
            os.close(slave)
        os.set_blocking(master, False)
        self._fd = master
        asyncio.get_running_loop().add_reader(master, self._on_readable)
        log.info("lesson shell %s: opened into %s", self.panel, self.container)

    def _on_readable(self) -> None:
        try:
            data = os.read(self._fd, 65536)
        except BlockingIOError:
            return
        except OSError:
            data = b""
        if not data:
            self._on_exit()
            return
        self._scroll += data
        if len(self._scroll) > SCROLLBACK:
            del self._scroll[:len(self._scroll) - SCROLLBACK]
        self._send({"type": "out", "b64": base64.b64encode(data).decode()})
        text = plain(data.decode("utf-8", "replace"))
        if text:
            self._buffer_record(text)
            if self._dig_armed:
                self._buffer_digest(text)

    def _send(self, msg: dict) -> None:
        for q in list(self.viewers):
            try:
                q.put_nowait(msg)
            except asyncio.QueueFull:
                # Dropped, not waited on: its stream ends at "lagged" and the
                # browser reconnects to the scrollback.
                self.viewers.discard(q)
                q.get_nowait()
                q.put_nowait({"type": "lagged"})

    # --- the lesson record: coalesced output ---

    def _buffer_record(self, text: str) -> None:
        self._rec_buf.append(text)
        self._rec_len += len(text)
        if self._rec_len >= RECORD_CHUNK:
            self._flush_record()
        elif self._rec_timer is None:
            self._rec_timer = asyncio.get_running_loop().call_later(RECORD_FLUSH_S, self._flush_record)

    def _flush_record(self) -> None:
        if self._rec_timer is not None:
            self._rec_timer.cancel()
            self._rec_timer = None
        if self._rec_buf:
            text = "".join(self._rec_buf)
            self._rec_buf.clear()
            self._rec_len = 0
            if text.strip():
                self._record("out", text)

    # --- the digest the assistant sees once a command's output settles ---

    def _buffer_digest(self, text: str) -> None:
        self._dig_buf.append(text)
        self._dig_len += len(text)
        while self._dig_len > DIGEST_CAP * 2 and len(self._dig_buf) > 1:
            self._dig_len -= len(self._dig_buf.pop(0))
        self._arm_digest()

    def _arm_digest(self) -> None:
        if self._dig_timer is not None:
            self._dig_timer.cancel()
        self._dig_timer = asyncio.get_running_loop().call_later(DIGEST_QUIET_S, self._flush_digest)

    def _flush_digest(self) -> None:
        self._dig_timer = None
        self._dig_armed = False
        text = "".join(self._dig_buf)
        self._dig_buf.clear()
        self._dig_len = 0
        text = text.strip()
        if text:
            self._digest(text[-DIGEST_CAP:])

    # --- input, size, viewers ---

    async def write(self, data: str) -> None:
        await self.ensure()
        if "\r" in data or "\n" in data:
            self._dig_armed = True
            self._arm_digest()
            line = plain(data).strip()
            if line:
                self._record("in", line)
        raw = data.encode()
        while raw:
            try:
                n = os.write(self._fd, raw)
            except BlockingIOError:
                await asyncio.sleep(0.01)
                continue
            raw = raw[n:]

    def resize(self, rows: int, cols: int) -> None:
        self._size = (max(2, min(rows, 300)), max(10, min(cols, 500)))
        if self._fd is not None:
            self._resize_fd(self._fd)

    def _resize_fd(self, fd: int) -> None:
        rows, cols = self._size
        fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))

    def attach(self) -> asyncio.Queue:
        q: asyncio.Queue = asyncio.Queue(maxsize=VIEWER_QUEUE)
        if self._scroll:
            q.put_nowait({"type": "out", "b64": base64.b64encode(bytes(self._scroll)).decode()})
        self.viewers.add(q)
        if self._idle_timer is not None:
            self._idle_timer.cancel()
            self._idle_timer = None
        return q

    def detach(self, q: asyncio.Queue) -> None:
        self.viewers.discard(q)
        if not self.viewers and self.alive and self._idle_timer is None:
            self._idle_timer = asyncio.get_running_loop().call_later(IDLE_S, self.close)

    # --- ending ---

    def _on_exit(self) -> None:
        self._flush_record()
        self._teardown()
        self._send({"type": "exit"})

    def _teardown(self) -> None:
        if self._fd is not None:
            try:
                asyncio.get_running_loop().remove_reader(self._fd)
            except RuntimeError:
                pass
            os.close(self._fd)
            self._fd = None
        proc, self._proc = self._proc, None
        if proc is not None and proc.poll() is None:
            try:
                os.killpg(proc.pid, signal.SIGHUP)
            except ProcessLookupError:
                pass
            loop = asyncio.get_running_loop()
            loop.call_later(2.0, _reap, proc)
        elif proc is not None:
            proc.wait()

    def close(self) -> None:
        """End the shell and release everything it holds."""
        for timer in (self._rec_timer, self._dig_timer, self._idle_timer):
            if timer is not None:
                timer.cancel()
        self._rec_timer = self._dig_timer = self._idle_timer = None
        self._flush_record()
        self._dig_buf.clear()
        self._teardown()
        self._send({"type": "closed"})
        self.viewers.clear()
        self._scroll = bytearray()
        log.info("lesson shell %s: closed", self.panel)


def _reap(proc: subprocess.Popen) -> None:
    if proc.poll() is None:
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        try:
            proc.wait(timeout=1)
        except subprocess.TimeoutExpired:
            log.warning("lesson shell pid %d did not exit after SIGKILL", proc.pid)
