"""What is on the Morning page whatever the day (extensions/morning.py): the owner's links, in
<state dir>/morning-links.json.

A file that is there and cannot be read is said to be damaged. It is never taken for an empty one, and never written over.
"""
from __future__ import annotations

import json
import logging
import re

import siteconfig

log = logging.getLogger("vessel-writer.morning")

EARLIER = siteconfig.STATE_DIR / "morning-now.json"      # what was being worked on, when that was kept apart from the days
LINKS = siteconfig.STATE_DIR / "morning-links.json"
LINKS_MAX = 40


# What a row may link to, and a path on the writer's own address. A second slash or a backslash there would make it
# another host's, so no address may have a backslash at all.
ADDRESS = re.compile(r"(?:(?:https?:|slack:|mailto:)[^\s\\\x00-\x1f\x7f-\x9f]+|doc:[^\\\x00-\x1f\x7f-\x9f]+"
                     r"|/(?:[^/\s\\\x00-\x1f\x7f-\x9f][^\s\\\x00-\x1f\x7f-\x9f]*)?)", re.IGNORECASE)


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


def links() -> list[dict]:
    """[{id, name, link}], in the order they were added."""
    return _read(LINKS, {"links": []}, lambda v: isinstance(v, dict) and isinstance(v.get("links"), list) and all(
        isinstance(one, dict) and all(isinstance(one.get(k), str) for k in ("id", "name", "link")) for one in v["links"]))["links"]


def earlier() -> list[dict]:
    """The things that were being worked on, for the list. One that cannot be read has nothing for it."""
    try:
        held = [one["item"] for one in json.loads(EARLIER.read_text(encoding="utf-8"))["slots"] if one]
        return [item for item in held if all(isinstance(item[key], str) for key in ("id", "what", "why", "source"))]
    except FileNotFoundError:
        return []
    except (OSError, ValueError, KeyError, TypeError) as e:
        log.warning("%s cannot be read, and is left as it is: %s", EARLIER.name, e)
        return []


def forget_earlier() -> None:
    """Once they are in the list. A file that could not be read is kept."""
    if earlier():
        EARLIER.unlink(missing_ok=True)
