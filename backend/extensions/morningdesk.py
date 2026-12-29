"""What is on the Morning page whatever the day (extensions/morning.py): the things being worked on, in
<state dir>/morning-now.json.

It is apart from the days, so that no put of a morning touches it. A thing in one of the three places is also carried
into each new morning, as one put off is: that is what keeps its conversation, its number and its place in the list
for when it is sent back.

A file that is there and cannot be read is said to be damaged. It is never taken for an empty one, and never written over.
"""
from __future__ import annotations

import json
import logging

import siteconfig

log = logging.getLogger("vessel-writer.morning")

NOW = siteconfig.STATE_DIR / "morning-now.json"
PLACES = 3
TURNS = ("owner", "assistant")


class Damaged(Exception):
    pass


def _read(path, empty, sound):
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
        if sound(value):
            return value
        wrong = "it does not hold what it should"
    except FileNotFoundError:
        return empty
    except (OSError, ValueError) as e:
        wrong = e
    log.error("%s cannot be read: %s", path.name, wrong)
    raise Damaged(path.name)


def _held(value) -> bool:
    return value is None or (isinstance(value, dict) and isinstance(value.get("item"), dict) and isinstance(value["item"].get("id"), str)
                             and isinstance(value["item"].get("what"), str) and value.get("turn") in TURNS and isinstance(value.get("next"), str))


def now() -> dict:
    """{slots: three of {item, next, turn, since} or None, suggested: {id, why} or None}."""
    return _read(NOW, {"slots": [None] * PLACES, "suggested": None}, lambda v: (
        isinstance(v, dict) and isinstance(v.get("slots"), list) and len(v["slots"]) == PLACES and all(map(_held, v["slots"]))
        and (v.get("suggested") is None or (isinstance(v["suggested"], dict) and isinstance(v["suggested"].get("id"), str)))))


def items(now: dict) -> dict[str, dict]:
    """The things being worked on, by id."""
    return {held["item"]["id"]: held["item"] for held in now["slots"] if held}
