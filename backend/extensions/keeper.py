"""Secrets for actions (docs/actions.md). The writer passes a value on to the keeper, a program on the machine that runs the scripts, and
does not have it afterwards: there is no route, and nothing in here, that asks for one back. WRITER_SECRETS_KEEPER is the command that
reaches it; tools/keep_secrets.py is one, and says what a keeper is asked. A document holds a secret's name alone.
"""
from __future__ import annotations

import asyncio
import json
import os
import re
import shlex

from fastapi import APIRouter, HTTPException, Request

import actions

from . import comments, registry
from .actionnodes import OFFERED as ACTIONS_OFFERED, _owner_only

router = APIRouter()
KEEPER = shlex.split(os.environ.get("WRITER_SECRETS_KEEPER", ""))
OFFERED = ACTIONS_OFFERED and bool(KEEPER)
VALUE_MIN, VALUE_CAP, WAIT_S = 6, 4000, 25


async def _ask(asked: dict) -> dict:
    process = None
    try:
        process = await asyncio.create_subprocess_exec(*KEEPER, stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL)
        out, _ = await asyncio.wait_for(process.communicate(json.dumps(asked).encode() + b"\n"), WAIT_S)
        said = json.loads(out)
    except (OSError, ValueError, asyncio.TimeoutError):
        said = None
    finally:
        if process is not None and process.returncode is None:
            process.kill()
    if not isinstance(said, dict):
        raise HTTPException(502, "the keeper of the secrets does not answer")
    if "wrong" in said:
        text = str(said["wrong"])[:300]
        raise HTTPException(409, "the keeper refused" if asked.get("value") and asked["value"] in text else text)
    return said


def _name(body: dict) -> str:
    if not isinstance(name := body.get("name"), str) or not actions.SECRET.fullmatch(name):
        raise HTTPException(400, "a secret's name is small letters, digits and -, at most 40")
    return name


def _action(body: dict) -> str:
    if not isinstance(ident := body.get("action"), str) or not actions.ID.fullmatch(ident) or not any(i.get("kind") == "secret" for i in actions.look(ident)["inputs"]):
        raise HTTPException(400, "that action asks for no secret")
    return ident


def _done() -> dict:
    comments._publish({"type": "secrets_changed"})
    return {"ok": True}


async def names():
    """[{name, at, for}]: what is kept, and which actions may have it. Never a value."""
    said = await _ask({"do": "names"})
    return {"secrets": [{"name": s["name"], "at": s.get("at"), "for": s.get("for", [])} for s in said.get("secrets", [])]}


async def keep(body: dict, request: Request):
    """{name, value, action, replace}: passed on to the keeper, for this action to be given."""
    _owner_only(request)
    name, ident, value = _name(body), _action(body), body.get("value")
    if not isinstance(value, str) or not VALUE_MIN <= len(value) <= VALUE_CAP or re.search(r"[\x00-\x1f\x7f]", value):
        raise HTTPException(400, f"a secret is one line of {VALUE_MIN} to {VALUE_CAP} characters")
    await _ask({"do": "keep", "name": name, "value": value, "for": ident, "replace": body.get("replace") is True})
    return _done()


async def allow(body: dict, request: Request):
    """{name, action}: this action may have it as well."""
    _owner_only(request)
    await _ask({"do": "allow", "name": _name(body), "for": _action(body)})
    return _done()


async def forget(body: dict, request: Request):
    """{name}"""
    _owner_only(request)
    await _ask({"do": "forget", "name": _name(body)})
    return _done()


if OFFERED:
    router.get("/api/secrets")(names)
    for does in (keep, allow, forget):
        router.post(f"/api/secrets/{does.__name__}")(does)
    registry.route(router)
