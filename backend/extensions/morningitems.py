"""What is the same about an item of the Morning page whatever the day (extensions/morning.py): its number, which it
keeps for good and which no other item is ever given, and what is known of one that is on no stored day any more.

<state dir>/morning-numbers.json has the numbers given out: {"next": n, "of": {part: {id: n}}}.
<state dir>/morning-items/<number>.json has one archived item: its part, id and row, the day it was last on, and
what was said on it.
"""
from __future__ import annotations

import json
import logging

import siteconfig

log = logging.getLogger("vessel-writer.morning")

NUMBERS = siteconfig.STATE_DIR / "morning-numbers.json"
ARCHIVE = siteconfig.STATE_DIR / "morning-items"


def given() -> dict | None:
    """The numbers there are, or None when they cannot be read: then none is shown and none given out, because one
    given twice could not be taken back."""
    try:
        held = json.loads(NUMBERS.read_text(encoding="utf-8"))
        of, following = held["of"], held["next"]
        if type(following) is int and all(type(n) is int and n < following for on in of.values() for n in on.values()):
            return held
        wrong = "it does not hold what it should"
    except FileNotFoundError:
        return {"next": 1, "of": {}}
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as e:
        wrong = e
    log.error("%s cannot be read, so the items have no numbers: %s", NUMBERS.name, wrong)
    return None


def number(rows: dict[str, dict[str, dict]], write) -> dict[str, dict[str, int]]:
    """{part: {id: number}} of a day's rows ({part: {id: row}}), new ones given the next. A pull request that is the
    same work as a need has the need's."""
    held = given()
    if held is None:
        return {part: {} for part in rows}
    before = held["next"]
    for part, on in rows.items():
        of = held["of"].setdefault(part, {})
        for key, row in on.items():
            if key not in of and not (part == "prs" and row.get("need") in rows["needs"]):
                of[key] = held["next"]
                held["next"] += 1
    if held["next"] != before:
        write(NUMBERS, held)
    of = held["of"]
    return {part: {key: of["needs"][row["need"]] if part == "prs" and row.get("need") in rows["needs"] else of[part][key]
                   for key, row in on.items()} for part, on in rows.items()}


def named(wanted: int) -> list[tuple[str, str]]:
    """The (part, id) that have a number."""
    held = given() or {"of": {}}
    return [(part, key) for part, on in held["of"].items() for key, n in on.items() if n == wanted]


def archived(wanted: int) -> dict | None:
    try:
        held = json.loads((ARCHIVE / f"{int(wanted)}.json").read_text(encoding="utf-8"))
        return held if isinstance(held, dict) else None
    except FileNotFoundError:
        return None
    except (OSError, ValueError) as e:
        log.error("the archived item %s cannot be read: %s", wanted, e)
        return None


def archive(part: str, key: str, row: dict, date: str, said: list[dict], write) -> None:
    """Keep an item that leaves a day. What was said before is kept with what is said now, each message once."""
    held = given()
    n = held and held["of"].get(part, {}).get(key)
    if not n:
        return
    before = archived(n) or {"messages": [], "last": ""}
    have = {m["id"] for m in said}
    messages = sorted([*(m for m in before["messages"] if m["id"] not in have), *said], key=lambda m: m["at"])
    newest = {"row": row, "last": date} if date >= before["last"] else {"row": before["row"], "last": before["last"]}
    write(ARCHIVE / f"{n}.json", {"number": n, "part": part, "id": key, **newest, "messages": messages})
