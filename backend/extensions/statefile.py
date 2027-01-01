"""Small JSON state files for extensions whose state must outlive a restart.

A restart is not a decision the owner made. Twice now a deploy has silently
dropped his open comments and put him back in solitude while he was mid-draft,
and he reasonably read that as the feature being broken. So the state that
represents a choice he made gets written down.

Deliberately off the writing path: nothing here is called from on_save. Writes
are whole-file-then-rename so a crash mid-write leaves the previous state, and
every failure is logged and swallowed, because losing persistence is a far
smaller fault than failing the request that triggered it.
"""
from __future__ import annotations

import json
import logging
import os
import time
from pathlib import Path

import siteconfig
import textclean

log = logging.getLogger("vessel-writer.statefile")

STATE_DIR = siteconfig.STATE_DIR
_untouchable: set[str] = set()      # names whose file could be neither read nor put aside


def load(name: str, default):
    """What save() was given, less any half of a character it held (textclean)."""
    path = STATE_DIR / f"{name}.json"
    try:
        raw = path.read_text()
        value = json.loads(raw)
        return textclean.clean(value) if textclean.SUSPECT.search(raw.encode("utf-8", "surrogatepass")) else value
    except FileNotFoundError:
        return default
    except (OSError, ValueError) as exc:
        _put_aside(name, path, exc)
        return default


def _put_aside(name: str, path: Path, why: Exception) -> None:
    """A file that cannot be read may still hold everything but one byte. It keeps a name of its own, or the next save would write
    the empty state over it. Where it cannot even be renamed, nothing is saved under its name until a restart."""
    aside = path.with_name(f"{name}.unreadable-{time.time_ns()}")
    try:
        os.rename(path, aside)
        log.error("state %s cannot be read (%s): put aside as %s, starting empty", name, type(why).__name__, aside.name)
    except OSError as exc:
        _untouchable.add(name)
        log.error("state %s cannot be read (%s) nor put aside (%s): starting empty, and nothing is saved over it", name, type(why).__name__, exc)


def save(name: str, value) -> None:
    if name in _untouchable:
        return
    try:
        STATE_DIR.mkdir(parents=True, exist_ok=True)
        tmp = STATE_DIR / f"{name}.json.tmp"
        tmp.write_text(json.dumps(value))
        os.replace(tmp, STATE_DIR / f"{name}.json")
    except (OSError, TypeError, ValueError) as exc:
        log.warning("state %s not written (%s)", name, exc)
