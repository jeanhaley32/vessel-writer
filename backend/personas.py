"""Several assistants in one writer: each a persona with a name and a key of its own.

A request that carries a persona's key as its bearer token is that persona's, whether or not the writer has a login. It has the
assistant's part: it is never the owner, whatever it says in a body. The writer's own token, and on a writer without a login
a request with no key at all, are as they were. So where there is no login, a key says who somebody is; it keeps nobody out.

A key is shown once, when it is made, and only its hash is kept. A persona that is switched off, or taken away, is refused
from the next request on; what it wrote keeps its name.
"""
from __future__ import annotations

import contextvars
import hashlib
import hmac
import json
import os
import re
import secrets
import threading
import time

import siteconfig

PREFIX = "vwp_"
NAME_MAX, MOST = 40, 50
SEEN_EVERY_S = 60      # how often it is written down that a persona was here
FILE = siteconfig.STATE_DIR / "personas.json"
_lock = threading.Lock()

current: contextvars.ContextVar[dict | None] = contextvars.ContextVar("persona", default=None)      # whose request this is


def _load() -> list[dict]:
    """A file that is there and cannot be read is an error: taken for none, the next change would write it away."""
    try:
        return json.loads(FILE.read_text(encoding="utf-8"))["personas"]
    except FileNotFoundError:
        return []


def _save(found: list[dict]) -> None:
    FILE.parent.mkdir(parents=True, exist_ok=True)
    temporary = FILE.with_suffix(".tmp")
    with open(os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as out:
        json.dump({"personas": found}, out, ensure_ascii=False)
    os.replace(temporary, FILE)


def _hash(key: str) -> str:
    return hashlib.sha256(key.encode()).hexdigest()


def shown(persona: dict) -> dict:
    """Without its key's hash."""
    return {k: persona.get(k) for k in ("id", "name", "about", "created", "seen", "off")}


def everyone() -> list[dict]:
    return [shown(p) for p in _load()]


def find(ident: str) -> dict | None:
    return next((p for p in _load() if p["id"] == ident), None)


def named(name: str) -> dict | None:
    return next((p for p in _load() if p["name"].casefold() == name.casefold()), None)


def is_key(bearer: str) -> bool:
    return bearer.startswith(PREFIX)


def by_key(key: str) -> dict | None:
    """The persona whose key this is, or None: unknown, or switched off."""
    wanted = _hash(key)
    persona = next((p for p in _load() if hmac.compare_digest(p["key"], wanted)), None)
    if persona is None or persona.get("off"):
        return None
    if time.time() - (persona.get("seen") or 0) > SEEN_EVERY_S:
        with _lock:
            found = _load()
            for p in found:
                if p["id"] == persona["id"]:
                    p["seen"] = time.time()
            _save(found)
    return persona


def name_problem(name, taken: str = "") -> str | None:
    """What is wrong with a name, for the one who gave it. `taken`: the id of the persona it is for."""
    if not isinstance(name, str) or not re.fullmatch(r"[^\W_][\w .'-]*", name.strip()) or len(name.strip()) > NAME_MAX:
        return f"a name is letters, digits, spaces and . ' - _, starts with a letter or digit, and is at most {NAME_MAX} long"
    other = named(" ".join(name.split()))
    if other and other["id"] != taken:
        return "there is an assistant with that name already"
    return None


def make(name: str, about: str = "") -> tuple[dict, str]:
    """(the persona, its key). The key cannot be had again."""
    key = PREFIX + secrets.token_urlsafe(32)
    persona = {"id": secrets.token_hex(4), "name": " ".join(name.split()), "about": about, "key": _hash(key), "created": time.time(), "seen": None, "off": False}
    with _lock:
        _save([*_load(), persona])
    return persona, key


def change(ident: str, **changed) -> dict | None:
    with _lock:
        found = _load()
        for p in found:
            if p["id"] == ident:
                p.update(changed)
                _save(found)
                return p
    return None


def rekey(ident: str) -> str | None:
    """A new key; the old one is good for nothing from now on."""
    key = PREFIX + secrets.token_urlsafe(32)
    return key if change(ident, key=_hash(key)) else None


def remove(ident: str) -> bool:
    with _lock:
        found = _load()
        left = [p for p in found if p["id"] != ident]
        if len(left) != len(found):
            _save(left)
        return len(left) != len(found)


def signature() -> dict:
    """What a persona's request adds to what it writes down: who, by id and by the name it had then. Nothing for another's."""
    persona = current.get()
    return {"persona": persona["id"], "as": persona["name"]} if persona else {}


def by_name() -> str | None:
    persona = current.get()
    return persona["name"] if persona else None
