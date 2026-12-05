"""The proctor: marks a student's work against a check the student cannot edit.

The script's "exercises" (see lessonscript.py) name a folder in the student's
workspace and a check script kept on this side. The check is piped into a
throwaway container with no network, which has the workspace mounted
read-only and the exercise folder as its working directory; exit 0 is a pass. Nothing of the student's
runs on the host, and he cannot reach the check or edit it. His own code runs in the
same process as the check, so a determined student could fake a pass; this marks
practice work, it is not an exam.

Config: SCHOOL_WORKSPACE (the student's workspace on this machine; required, and
an exercise's folder is copied there from `workspace/<dir>` beside the script the
moment its `requires` flags are met), SCHOOL_IMAGE (default python:3.13-alpine),
SCHOOL_CHECKS_DIR (default a `checks` folder beside the script).
"""
from __future__ import annotations

import asyncio
import os
import posixpath
import re
import signal
import stat
import time
from dataclasses import dataclass
from pathlib import Path

from . import lessonscript

IMAGE = os.environ.get("SCHOOL_IMAGE") or "docker.io/library/python:3.13-alpine"
OUTPUT_CAP = 1200
MIN_INTERVAL_S = 5.0
DEFAULT_TIMEOUT_S = 20
MAX_TIMEOUT_S = 60
COMMAND = re.compile(r"^(?:submit|check(?: my work)?|hand it in)(?:\s+(\S+))?$", re.IGNORECASE)

_lock = asyncio.Lock()
_last: dict[str, float] = {}


@dataclass
class Outcome:
    exercise: str
    verdict: str          # pass, fail, error, closed, none, slow
    attempts: int = 0
    output: str = ""
    beats: list[dict] | None = None
    skills: list[dict] | None = None   # the skills a pass earns, for the caller to put on the sheet


def checks_dir() -> Path:
    return Path(os.environ.get("SCHOOL_CHECKS_DIR") or lessonscript.SCRIPT.parent / "checks")


def parse(text: str) -> str | None:
    """"" for a bare submit, the exercise id when one is named, None for any other line."""
    match = COMMAND.match(" ".join(text.split()))
    return None if match is None else (match.group(1) or "")


def _safe_dir(raw) -> str | None:
    if not isinstance(raw, str) or not raw or raw.startswith("/"):
        return None
    clean = posixpath.normpath(raw)
    return None if clean.startswith("..") or clean == "." else clean


def _safe_check(raw) -> Path | None:
    if not isinstance(raw, str) or not re.fullmatch(r"[A-Za-z0-9_.-]+\.py", raw) or ".." in raw:
        return None
    path = checks_dir() / raw
    return path if path.is_file() else None


def edited_at(ex: dict) -> float:
    """When the student last edited the exercise's folder: the newest file time, if some file is newer than the
    delivery copy (the oldest). 0 if nothing was touched since delivery. The walk never follows a link the student
    planted: his folder, and anything in it, is read with lstat, and an error reads as "not edited"."""
    directory = _safe_dir(ex.get("dir"))
    try:
        root = _workspace() / directory if directory else None
        if root is None or root.is_symlink() or not root.is_dir():
            return 0.0
        times = []
        for count, path in enumerate(root.rglob("*")):
            if count >= 300:
                break
            if "__pycache__" in path.parts:
                continue
            info = path.lstat()
            if stat.S_ISREG(info.st_mode):
                times.append(info.st_mtime)
    except OSError:
        return 0.0
    return max(times) if times and max(times) - min(times) > 2.0 else 0.0


def pick(exercises: dict, flags: set[str], wanted: str, recent=None) -> str | None:
    """The exercise to mark: the one named; else, of the open unpassed ones, the one whose folder the student edited
    last (`recent(exercise)`, 0 if untouched); else the lowest-order one."""
    def passed(ex):
        return bool((ex.get("pass") or {}).get("set")) and ex["pass"]["set"][0] in flags
    if wanted:
        return wanted if wanted in exercises else None
    open_ones = [(ex.get("order", 0), name) for name, ex in exercises.items()
                 if set(ex.get("requires") or []) <= flags and not passed(ex)]
    if not open_ones:
        return None
    if recent is not None and len(open_ones) > 1:
        touched = [(recent(exercises[name]), name) for _, name in open_ones]
        newest = max(touched)
        if newest[0] > 0:
            return newest[1]
    return min(open_ones)[1]


PLACEHOLDER = re.compile(r"(?P<block>^[ \t]*\{output\}[ \t]*$)|\{output\}|\{attempts\}", re.MULTILINE)
FENCE_RUN = re.compile(r"`{3,}")


def _fenced(output: str) -> str:
    """The output as a code block that keeps its shape. A run of three backticks inside it gets a zero-width
    space between each, so nothing the student's code prints can close the fence and write markup after it."""
    safe = FENCE_RUN.sub(lambda m: "`\u200b".join("`" * len(m.group())), output.rstrip("\n"))
    return f"```\n{safe}\n```"


AUTHOR_FENCED = re.compile(r"(^[ \t]*`{3,}[^\n]*\n)[ \t]*\{output\}[ \t]*(\n[ \t]*`{3,}[ \t]*$)", re.MULTILINE)


def _fill(beats, output: str, attempts: int) -> list[dict]:
    """Put the output and the attempt count into the beats' text. {output} alone on its line becomes a code
    block, unless the author already fenced it; inside a sentence it is dropped in as it is."""
    def inside_fence(match):
        return match.group(1) + FENCE_RUN.sub(lambda m: "`\u200b".join("`" * len(m.group())), output.rstrip("\n")) + match.group(2)
    def swap(match):
        if match.group("block") is not None:
            return _fenced(output)
        return output if match.group(0) == "{output}" else str(attempts)
    filled = []
    for beat in beats or []:
        beat = dict(beat)
        if isinstance(beat.get("text"), str):
            beat["text"] = PLACEHOLDER.sub(swap, AUTHOR_FENCED.sub(inside_fence, beat["text"]))
        filled.append(beat)
    return filled


def _hints(session: str, name: str, ex: dict, attempts: int, output: str) -> list[dict]:
    """The ladder tier the student has reached and not yet seen: "fail_after": {"3": [beats], "6": [beats]}.
    Attempts that errored count too, so a tier is the highest one at or below the count that has not played; tiers
    passed over are marked seen so they never play late."""
    tiers = ex.get("fail_after")
    if not isinstance(tiers, dict):
        return []
    reached = sorted((int(k) for k in tiers if str(k).isdigit() and int(k) <= attempts), reverse=True)
    beats: list[dict] = []
    for count, key in enumerate(reached):
        first = lessonscript.bump(session, f"hint:{name}:{key}") == 1
        if first and count == 0:
            beats = _fill(tiers.get(str(key)), output, attempts)
    return beats


def skills_to_award(skills, sheet_skills) -> list[dict]:
    """Of the skills an exercise awards, those the sheet does not hold yet at that level, so a second pass adds nothing.
    A skill with a name that is not text, or a level that is not a whole number from 1 to 10, is left out."""
    held = {s.get("name"): s.get("level", 0) for s in sheet_skills or [] if isinstance(s, dict)}
    def ok(sk):
        level = sk.get("level", 1) if isinstance(sk, dict) else None
        return (isinstance(sk, dict) and isinstance(sk.get("name"), str) and sk["name"]
                and isinstance(level, int) and not isinstance(level, bool) and 1 <= level <= 10)
    return [sk for sk in skills or [] if ok(sk) and held.get(sk["name"], 0) < sk.get("level", 1)]


def _workspace() -> Path:
    return Path(os.path.expanduser(os.environ.get("SCHOOL_WORKSPACE", ""))).resolve()


async def _tail(stream, cap: int) -> bytes:
    """Read a stream to its end, keeping only the last `cap` bytes, so output cannot fill memory."""
    kept = b""
    while chunk := await stream.read(65536):
        kept = (kept + chunk)[-cap:]
    return kept


async def _exec(directory: str, check: Path, timeout: int) -> tuple[int, str]:
    """Run the check in a throwaway container with no network and the workspace mounted read-only. The whole
    workspace is mounted, not the folder, so a symlink the student planted resolves inside the container.
    `timeout` runs inside, because killing the podman client alone would leave the check running."""
    name = f"school-check-{os.getpid()}-{time.monotonic_ns()}"
    proc = await asyncio.create_subprocess_exec(
        "podman", "run", "--rm", "-i", "--name", name, "--network", "none", "--memory", "256m", "--pids-limit", "64",
        "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--read-only", "--tmpfs", "/tmp",
        "-e", "PYTHONDONTWRITEBYTECODE=1", "-v", f"{_workspace()}:/ws:ro", "-w", f"/ws/{directory}", IMAGE,
        "timeout", "-k", "2", str(timeout), "python3", "-",
        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT,
        start_new_session=True)
    try:
        proc.stdin.write(check.read_bytes())
        await proc.stdin.drain()
        proc.stdin.close()
        out, _ = await asyncio.wait_for(asyncio.gather(_tail(proc.stdout, OUTPUT_CAP), proc.wait()), timeout + 15)
    except (asyncio.TimeoutError, BrokenPipeError, ConnectionResetError):
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        await proc.wait()
        remove = await asyncio.create_subprocess_exec("podman", "rm", "-f", name, stdout=asyncio.subprocess.DEVNULL,
                                                      stderr=asyncio.subprocess.DEVNULL)
        await remove.wait()
        return 124, ""
    return proc.returncode, out.decode("utf-8", "replace")


async def submit(session: str, wanted: str) -> Outcome:
    """Mark the student's work. The verdict's beats come back filled in, ready to play."""
    script = lessonscript.script()
    exercises = script.get("exercises") or {}
    flags = lessonscript.flags(session)
    name = pick(exercises, flags, wanted, edited_at)
    if name is None:
        return Outcome(wanted, "none")
    ex = exercises[name]
    if not set(ex.get("requires") or []) <= flags:
        return Outcome(name, "closed")
    directory, check = _safe_dir(ex.get("dir")), _safe_check(ex.get("check"))
    if directory is None or check is None or not os.environ.get("SCHOOL_WORKSPACE", "").strip():
        return Outcome(name, "error", beats=ex.get("error", {}).get("beats"))
    if _lock.locked() or time.monotonic() - _last.get(session, 0) < MIN_INTERVAL_S:
        return Outcome(name, "slow")
    async with _lock:
        _last[session] = time.monotonic()
        timeout = min(int(ex.get("timeout") or DEFAULT_TIMEOUT_S), MAX_TIMEOUT_S)
        try:
            code, output = await _exec(directory, check, timeout)
        except OSError:
            return Outcome(name, "error", beats=_fill((ex.get("error") or {}).get("beats"), "", 0))
    attempts = lessonscript.bump(session, f"submit:{name}")
    if code == 0:
        for flag in (ex.get("pass") or {}).get("set") or []:
            lessonscript.set_flag(session, flag)
        return Outcome(name, "pass", attempts, output, _fill((ex.get("pass") or {}).get("beats"), output, attempts),
                       skills=(ex.get("pass") or {}).get("skills"))
    verdict = "error" if code in (124, 125, 126, 127, 137) else "fail"
    beats = _fill((ex.get(verdict) or ex.get("fail") or {}).get("beats"), output, attempts)
    if verdict == "fail":
        beats += _hints(session, name, ex, attempts, output)
    return Outcome(name, verdict, attempts, output, beats)


async def deliver(flags: set[str]) -> list[str]:
    """Copy the folder of each exercise that has just opened into the student's workspace, once.
    Returns the folders delivered. Nothing is overwritten, so work already there is safe.
    The copy runs in a throwaway container that sees only the workspace, so a symlink the student
    planted there leads nowhere on this machine."""
    target = os.environ.get("SCHOOL_WORKSPACE", "").strip()
    if not target:
        return []
    delivered = []
    for ex in (lessonscript.script().get("exercises") or {}).values():
        directory = _safe_dir(ex.get("dir"))
        if directory is None or not set(ex.get("requires") or []) <= flags:
            continue
        source = lessonscript.SCRIPT.parent / "workspace" / directory
        if not source.is_dir():
            continue
        proc = await asyncio.create_subprocess_exec(
            "podman", "run", "--rm", "--network", "none", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
            "-v", f"{_workspace()}:/ws", "-v", f"{source.resolve()}:/src:ro", IMAGE,
            "sh", "-c", 'mkdir -p "$(dirname "$1")" && if [ -e "$1" ]; then exit 3; fi && cp -r /src "$1"', "sh",
            f"/ws/{directory}", stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL)
        if await proc.wait() == 0:
            delivered.append(directory)
    return delivered
