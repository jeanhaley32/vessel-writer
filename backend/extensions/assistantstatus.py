"""What the assistant is running on, for the line at the bottom of the page: its model, its effort, and what is left of
the plan's usage.

The model and effort are read from the last answer in the assistant's own transcript (transcript.py), so they are what is
in use, not what a settings file says. Usage comes from the file WRITER_USAGE_FILE names, which something else on the
machine keeps: {"session": {"used": 2.0, "resets_at": iso time}, "week": {...}, "at": epoch}. Neither needs the other.

The model and effort can be changed too, where WRITER_ASSISTANT_TMUX names the tmux session the assistant's terminal runs
in: the page picks from fixed lists, and the matching /model or /effort command is typed there. It is typed only at an
empty prompt, and what the terminal answered is what the page is told.
"""
from __future__ import annotations

import asyncio
import json
import os
import re
import subprocess
import time
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request

from . import registry, transcript

router = APIRouter()
USAGE_FILE = os.path.expanduser(os.environ.get("WRITER_USAGE_FILE", ""))
STALE_S = 30 * 60
TAIL = 512 * 1024
TMUX = os.environ.get("WRITER_ASSISTANT_TMUX", "").strip()
MODELS = ("claude-fable-5-2", "claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5")
EFFORTS = ("low", "medium", "high", "xhigh", "max")
_typing = asyncio.Lock()
_seen = (None, None, {})          # (path, mtime, answer): a poll that finds nothing new reads nothing


def running() -> dict:
    """{"model", "effort"} of the latest answer of the main conversation, or {}."""
    global _seen
    path = transcript.active_transcript()
    if not path:
        return {}
    try:
        mtime = os.path.getmtime(path)
        if _seen[:2] == (path, mtime):
            return _seen[2]
        with open(path, "rb") as f:
            f.seek(max(0, os.path.getsize(path) - TAIL))
            lines = f.read().split(b"\n")
    except OSError:
        return {}
    found = _seen[2] if _seen[0] == path else {}
    for line in reversed(lines):
        if b'"model"' not in line:
            continue
        try:
            record = json.loads(line)
        except ValueError:
            continue
        model = (record.get("message") or {}).get("model") if isinstance(record.get("message"), dict) else None
        if record.get("isSidechain") or not isinstance(model, str) or not model.startswith("claude-"):
            continue
        found = {"model": model, "effort": record.get("effort") if isinstance(record.get("effort"), str) else None}
        break
    _seen = (path, mtime, found)
    return found


def _available() -> None:
    if os.environ.get("ACTIVITY_ENABLED") != "1":       # the same consent as the activity feed: the transcript is read
        raise HTTPException(404, "this writer does not follow an assistant's session")


def usage() -> dict:
    if not USAGE_FILE:
        return {}
    try:
        kept = json.loads(Path(USAGE_FILE).read_text())
        if time.time() - kept["at"] > STALE_S:
            return {}
        return {name: {"left": max(0, round(100 - kept[name]["used"])), "resets_at": kept[name].get("resets_at")}
                for name in ("session", "week") if isinstance(kept.get(name), dict)}
    except (OSError, ValueError, KeyError, TypeError):
        return {}


@router.get("/api/assistant/status")
def get_status():
    _available()
    return {**running(), "usage": usage(), **({"models": MODELS, "efforts": EFFORTS} if TMUX else {})}


def _tmux(*args: str) -> str:
    done = subprocess.run(["tmux", *args], capture_output=True, text=True, timeout=5)
    if done.returncode:
        raise HTTPException(503, "the assistant's terminal is not running")
    return done.stdout


def prompt_text(pane: str) -> str | None:
    """What is typed at the prompt, "" when it is empty, None when there is no prompt to type at (a question is up)."""
    at = [i for i, line in enumerate(pane.splitlines()) if re.match(r"\s*❯", line)]
    if not at:
        return None
    lines = pane.splitlines()
    if at[-1] == 0 or not re.match(r"\s*─{10}", lines[at[-1] - 1]):
        return None
    return lines[at[-1]].split("❯", 1)[1].replace("\xa0", " ").strip()


def answers(pane: str, kind: str) -> list[str]:
    """The terminal's own words that it took the command: "Set effort level to medium (…)"."""
    return [m.strip() for m in re.findall(rf"^\s*(?:⎿\s*)?(Set {kind}\b.*)$", pane, re.M)]


@router.post("/api/assistant/settings")
async def change(request: Request, body: dict):
    """{"model": one of MODELS} or {"effort": one of EFFORTS}."""
    _available()
    if not TMUX:
        raise HTTPException(404, "this writer cannot change what the assistant runs on")
    if getattr(request.state, "role", None) in ("guest", "student"):
        raise HTTPException(403, "only the owner can change what the assistant runs on")
    kind = next((k for k in ("model", "effort") if k in body), "")
    value = body.get(kind)
    if len(body) != 1 or value not in {"model": MODELS, "effort": EFFORTS}.get(kind, ()):
        raise HTTPException(400, "choose one model or one effort from the lists")
    async with _typing:
        before = await asyncio.to_thread(_tmux, "capture-pane", "-p", "-t", TMUX)
        if prompt_text(before) != "":
            raise HTTPException(409, "something is typed or being asked in the terminal; finish that first")
        await asyncio.to_thread(_tmux, "send-keys", "-t", TMUX, "-l", f"/{kind} {value}")
        await asyncio.sleep(0.5)         # the command menu that opens as it is typed has to settle, or Enter picks from it
        await asyncio.to_thread(_tmux, "send-keys", "-t", TMUX, "Enter")
        earlier, said = answers(before, kind), []
        for turn in range(12):
            await asyncio.sleep(0.4)
            said = answers(await asyncio.to_thread(_tmux, "capture-pane", "-p", "-t", TMUX), kind)
            if said and (said != earlier or turn > 4):       # the same answer again looks like the one still showing
                return {"said": said[-1]}
    raise HTTPException(504, "the terminal did not confirm it; open the terminal to see what it is asking")


registry.route(router)
