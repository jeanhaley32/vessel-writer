"""What the assistant is running on, for the line at the bottom of the page: its model, its effort, and what is left of
the plan's usage.

The model and effort are read from the last answer in the assistant's own transcript (transcript.py), so they are what is
in use, not what a settings file says. Usage comes from the file WRITER_USAGE_FILE names, which something else on the
machine keeps (tools/statusline_usage.py, for one): {"session": {"used": 2.0, "resets_at": iso time}, "week": {...}, "at": epoch}. Neither needs the other.

The model and effort can be changed too, where WRITER_ASSISTANT_TMUX names the tmux session the assistant's terminal runs
in (WRITER_ASSISTANT_TMUX_SOCKET too, when it runs on a tmux server of its own, tmux -L): the page picks from the lists this module gives it, and the matching /model or /effort command is typed there. It is typed only at an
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
TMUX_SOCKET = os.environ.get("WRITER_ASSISTANT_TMUX_SOCKET", "").strip()
MODELS_FILE = os.path.expanduser(os.environ.get("WRITER_MODELS_FILE", ""))
EFFORTS = ("low", "medium", "high", "xhigh", "max")
FALLBACK = tuple({"id": i, "name": "", "efforts": list(EFFORTS)} for i in ("claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5"))
MODEL_ID = re.compile(r"claude-[a-z0-9-]{1,60}")
FAMILY = re.compile(r"claude-([a-z]+)-")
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


def models() -> list[dict]:
    """What can be chosen: the newest model of each family from WRITER_MODELS_FILE ({"models": [{"id", "name", "created",
    "efforts"}]}, which something else on the machine keeps up to date), so a model that comes out is on the list without a
    change here. The one in use is always on it. Without the file, a short list that will go stale."""
    try:
        listed = [m for m in json.loads(Path(MODELS_FILE).read_text())["models"]
                  if isinstance(m, dict) and isinstance(m.get("id"), str) and MODEL_ID.fullmatch(m["id"])] if MODELS_FILE else []
    except (OSError, ValueError, KeyError, TypeError):
        listed = []
    listed = sorted(listed, key=lambda m: str(m.get("created", "")), reverse=True) or list(FALLBACK)
    now, seen, out = running().get("model"), set(), []
    for m in listed:
        family = FAMILY.match(m["id"]).group(1) if FAMILY.match(m["id"]) else m["id"]
        if family in seen and m["id"] != now:
            continue
        seen.add(family)
        efforts = [e for e in EFFORTS if e in (m.get("efforts") or [])]
        if efforts:                         # one that takes no effort setting is not one this session can run on
            out.append({"id": m["id"], "name": m.get("name") if isinstance(m.get("name"), str) else "", "efforts": efforts})
    return out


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
    return {**running(), "usage": usage(), **({"models": models()} if TMUX else {})}


def _tmux(*args: str) -> str:
    server = ["-L", TMUX_SOCKET] if TMUX_SOCKET else []
    done = subprocess.run(["tmux", *server, *args], capture_output=True, text=True, timeout=5)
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
    """{"model": the id of one of models()} or {"effort": one of EFFORTS}."""
    _available()
    if not TMUX:
        raise HTTPException(404, "this writer cannot change what the assistant runs on")
    if getattr(request.state, "role", None) in ("guest", "student"):
        raise HTTPException(403, "only the owner can change what the assistant runs on")
    kind = next((k for k in ("model", "effort") if k in body), "")
    value = body.get(kind)
    if len(body) != 1 or not isinstance(value, str) or value not in {"model": [m["id"] for m in models()], "effort": EFFORTS}.get(kind, ()):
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
