"""Morning: one page a day of what needs the owner, which the assistant fills in.

Each day is <state dir>/mornings/<date>.json: the morning as the assistant put it, and beside it the owner's ticks,
the conversations on its rows (morningtalk.py) and the rows carried over or kept. A put only ever replaces the
morning, so a second one the same day keeps what was done and said.

A thing put off (marked tomorrow) is carried into the next morning when that is put, whether or not the assistant
lists it again, and so is one of the day's three that was not done. Ticks go on the latest morning only, so what is carried from a day no longer changes. A row that has
a conversation is never taken off its day by a later put of that day: it is kept there.

A morning is private. It stays in this writer's state folder, and what goes out on a stream is only its date.
Everything in it came through the assistant from mail, chat and tickets, so it is checked here and drawn as text.

The owner shares the screen at times, so the assistant marks what is private and one switch hides it, kept in
<state dir>/morning.json. What is hidden is left out of what the page is sent, not only of what it draws. That keeps
it off a screen; it is not access control, and ?all=1, which the assistant asks with, still answers everything.

Open pages follow along on the comments' stream, which every page already holds: one more held connection a tab
would use up what a browser allows over plain http. A "morning" event names the date, and the page reads it again.
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import tempfile
import time
import uuid
from datetime import date as Date, datetime, timedelta
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import JSONResponse

import personas
import siteconfig

from . import comments, features, morningdesk as desk, morningitems as items, morningtalk as talk, registry

log = logging.getLogger("vessel-writer.morning")

DIR = siteconfig.STATE_DIR / "mornings"
SETTINGS = siteconfig.STATE_DIR / "morning.json"
KEPT = 60
MAX_BYTES = 256 * 1024       # one morning as sent
NEEDS_MAX = 100
AHEAD_DAYS = 2               # a date further ahead than this is a mistake, and would stay the latest for ever
TEXT_CAP = 2000              # one message
THREE = 3                    # what has to be done today: this many at most
STEP_CAP = 500               # the next step of one of them, and why one is suggested
MESSAGES_MAX = 100           # messages on one row in one day
DAY_MESSAGES_MAX = 600       # and on all the rows of a day
PROBLEMS_SHOWN = 30
REQUIRED_SOURCES = ("calendar", "email", "tickets", "alerts")
GROUPS = ("comments", "ready", "review", "draft")      # of the owner's open pull requests, as the page lists them
MARKS = ("done", "tomorrow")
ANSWERED = ("no", "next", "source_name")      # added to the rows of a GET, and passed over when a morning is sent back
REPLY_URL = f"http://127.0.0.1:{os.environ.get('WRITER_PORT') or 8791}/api/morning/reply"

DAY = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")
TIME = re.compile(r"([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(?::[0-9]{2})?)(?:\.[0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})")
ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:#/-]{0,63}")
LINK = re.compile(r"(?:https?:|slack:|mailto:)[^\s\x00-\x1f\x7f]+|doc:[^\x00-\x1f\x7f]+", re.IGNORECASE)
WEB = re.compile(r"https?:[^\s\x00-\x1f\x7f]+", re.IGNORECASE)

router = APIRouter()
_sending: set[str] = set()      # ids of the messages that are on their way to the assistant


def _day(value) -> Date | None:
    if not isinstance(value, str) or not DAY.fullmatch(value):
        return None
    try:
        return Date.fromisoformat(value)
    except ValueError:
        return None


def _instant(value) -> datetime | None:
    found = TIME.fullmatch(value) if isinstance(value, str) else None
    if not found:
        return None
    try:
        return datetime.fromisoformat(found[1] + found[2].replace("Z", "+00:00"))
    except ValueError:
        return None


# ---- the checks: each says what is wrong with a value, or nothing ----

def _text(limit: int):
    def check(value):
        if value is None or (isinstance(value, str) and not value.strip()):
            return "is missing"
        if not isinstance(value, str):
            return "must be text"
        if len(value) > limit:
            return f"is longer than {limit} characters"
        try:
            value.encode()
        except UnicodeEncodeError:
            return "has a broken character in it"
    return check


def _ident(value):
    if value is None:
        return "is missing"
    if not isinstance(value, str) or not ID.fullmatch(value):
        return "must be 1 to 64 letters, digits or . _ : # / - and start with a letter or digit"


def _time(value):
    if value is None:
        return "is missing"
    if _instant(value) is None:
        return "must be a time with its zone, like 2026-12-29T09:30:00-05:00"


def _link(value):
    wrong = _text(2000)(value)
    if wrong:
        return wrong
    if not LINK.fullmatch(value):
        return "must start with http:, https:, slack:, mailto: or doc: (a document of this writer)"


def _web(value):
    wrong = _text(2000)(value)
    if wrong:
        return wrong
    if not WEB.fullmatch(value):
        return "must start with http: or https:"


_row_id = _text(200)      # a calendar's or a mailbox's own id, for the rows that need not have one


def _flag(value):
    if not isinstance(value, bool):
        return "must be true or false"


def _count(value):
    if value is None:
        return "is missing"
    if type(value) is not int or not 0 <= value <= 100000:
        return "must be a whole number"


def _severity(value):
    if value not in ("critical", "warning"):
        return "must be critical or warning"


def _group(value):
    if value not in GROUPS:
        return f"must be {', '.join(GROUPS[:-1])} or {GROUPS[-1]}"


def _number(value):
    if value is None:
        return "is missing"
    if type(value) is not int or not 1 <= value <= 10**9:
        return "must be a whole number, from 1"


PULL = {"repo": _text(200), "number": _number, "link": _web}      # one pull request


class _Check:
    """Reads what was sent and builds what is stored from the parts that are right, noting all that is wrong."""

    def __init__(self):
        self.problems: list[str] = []

    def no(self, problem: str):
        self.problems.append(problem)

    def record(self, where: str, value, required: dict, optional: dict | None = None, parts: tuple = ()) -> dict:
        """The fields of one object. `parts` are keys the caller reads itself. Any other key is refused, so
        that a misspelled field is said rather than dropped."""
        if not isinstance(value, dict):
            self.no(f"{where}: must be an object")
            return {}
        optional = optional or {}
        known = [*required, *optional, *parts]
        for key in value:
            if key not in known and key not in ANSWERED:
                self.no(f"{where}: {key[:40]!r} is not a field; the fields are {', '.join(known)}")
        kept = {}
        for key, check in [*required.items(), *optional.items()]:
            given = value.get(key)
            if key in optional and (given is None or given == ""):
                continue
            wrong = check(given)
            if wrong:
                self.no(f"{where}: {key} {wrong}")
            else:
                kept[key] = given
        return kept

    def items(self, where: str, holder, key: str, most: int) -> list:
        value = holder.get(key) if isinstance(holder, dict) else None
        if not isinstance(value, list):
            self.no(f"{where}{key} {'is missing' if value is None else 'must be a list'}")
            return []
        if len(value) > most:
            self.no(f"{where}{key}: {len(value)} things, {most} at most")
            return []
        return value


def _named(kind: str, at: int, thing, *keys) -> str:
    """What a problem is about, in words the sender can find it by."""
    for key in keys:
        if isinstance(thing, dict) and isinstance(thing.get(key), str) and thing[key].strip():
            return f"{kind} {at} ({thing[key][:40]})"
    return f"{kind} {at}"


def _once(c: _Check, where: str, thing: dict, taken: set, say: str):
    """No two rows of a part share an id, or they would share a conversation."""
    if "id" in thing:
        if thing["id"] in taken:
            c.no(f"{where}: {say}")
        taken.add(thing["id"])


def _pr(c: _Check, where: str, value) -> dict:
    """One row of the open pull requests: its own repo, number and link, or several of them in `prs`."""
    row = c.record(where, value, {"id": _row_id, "title": _text(300), "group": _group, "status": _text(300), "next": _text(500)},
                   {"who": _text(200), "since": _time, "need": _ident, "private": _flag}, parts=(*PULL, "prs"))
    if not isinstance(value, dict):
        return row
    if value.get("prs") is None:
        return {**row, **c.record(where, {key: value[key] for key in PULL if key in value}, PULL)}
    if any(value.get(key) not in (None, "") for key in PULL):
        c.no(f"{where}: give repo, number and link, or prs, not both")
    if value["prs"] == []:
        c.no(f"{where}: prs is empty")
    row["prs"] = [c.record(f"{where}: prs {n}", one, PULL) for n, one in enumerate(c.items(f"{where}: ", value, "prs", 12), 1)]
    return row


def check(sent, date: str) -> tuple[dict, list[str]]:
    """(the morning as it is stored, what is wrong with it). Nothing is stored when anything is."""
    c = _Check()
    if not isinstance(sent, dict):
        return {}, ["the morning must be a JSON object"]
    morning = c.record("the morning", sent, {"date": _text(10), "summary": _text(1000), "generated": _time},
                       parts=("sources", "needs", "calendar", "alerts", "waiting", "tickets", "handed", "prs"))
    day = _day(date)
    if morning.get("date") not in (None, date):
        c.no(f"date is {morning['date']}, and this is being put as the morning of {date}")
    if day > Date.today() + timedelta(days=AHEAD_DAYS):
        c.no(f"date: {date} is more than {AHEAD_DAYS} days ahead")

    morning["sources"], listed = [], set()
    for n, value in enumerate(c.items("", sent, "sources", 30), 1):
        where = _named("source", n, value, "id", "name")
        source = c.record(where, value, {"id": _ident, "name": _text(100), "ok": _flag}, {"checked": _time, "note": _text(300)})
        if source.get("ok") is True and "checked" not in source and not value.get("checked"):
            c.no(f"{where}: checked is missing: say when it was read")
        if source.get("ok") is False and "note" not in source and not value.get("note"):
            c.no(f"{where}: note is missing: say why it was not read")
        if "id" in source:
            if source["id"] in listed:
                c.no(f"{where}: two sources share this id")
            listed.add(source["id"])
        morning["sources"].append(source)
    for wanted in REQUIRED_SOURCES:
        if wanted not in listed:
            c.no(f"sources: {wanted} is not listed (list it with ok false and a note if it was not checked)")

    morning["needs"], ids = [], set()
    for n, value in enumerate(c.items("", sent, "needs", NEEDS_MAX), 1):
        where = _named("needs", n, value, "id", "what")
        need = c.record(where, value, {"id": _ident, "what": _text(300), "why": _text(1000), "source": _ident},
                        {"due": _text(100), "urgent": _flag, "link": _link, "private": _flag})
        if "source" in need and need["source"] not in listed:
            c.no(f"{where}: source {need['source']} is not one of the sources")
        if "id" in need:
            if need["id"] in ids:
                c.no(f"{where}: two things share this id")
            ids.add(need["id"])
        morning["needs"].append(need)

    morning["calendar"], meetings = [], set()
    for n, value in enumerate(c.items("", sent, "calendar", 60), 1):
        where = _named("calendar", n, value, "title")
        meeting = c.record(where, value, {"title": _text(300), "start": _time, "end": _time},
                           {"id": _row_id, "prep": _text(1000), "optional": _flag, "link": _link, "private": _flag})
        _once(c, where, meeting, meetings, "two meetings share this id; give each its own")
        start, end = _instant(meeting.get("start")), _instant(meeting.get("end"))
        if start and end and end < start:
            c.no(f"{where}: ends before it starts")
        if any(t and abs((t.date() - day).days) > 1 for t in (start, end)):
            c.no(f"{where}: is not on {date}; list only that day's meetings")
        morning["calendar"].append(meeting)

    alerts = sent.get("alerts")
    morning["alerts"] = c.record("alerts", alerts, {"from": _time, "to": _time}, parts=("items",))
    start, end = _instant(morning["alerts"].get("from")), _instant(morning["alerts"].get("to"))
    if start and end and end <= start:
        c.no("alerts: to must be after from")
    morning["alerts"]["items"], alert_ids = [], set()
    for n, value in enumerate(c.items("alerts: ", alerts, "items", 60) if isinstance(alerts, dict) else [], 1):
        where = _named("alert", n, value, "name", "id")
        alert = c.record(where, value, {"id": _text(64), "name": _text(300), "note": _text(1000), "severity": _severity},
                         {"week": _count, "link": _link, "private": _flag}, parts=("fired",))
        _once(c, where, alert, alert_ids, "two alerts share this id; give each its own")
        alert["fired"] = []
        times = c.items(f"{where}: ", value, "fired", 200) if isinstance(value, dict) else []
        if isinstance(value, dict) and value.get("fired") == []:
            c.no(f"{where}: fired has no times it fired")
        for pair in times:
            if not (isinstance(pair, list) and len(pair) == 2):
                c.no(f"{where}: each of fired is [start, end], with end null while it is still going")
                continue
            began, ended = _instant(pair[0]), _instant(pair[1])
            if not began or (pair[1] is not None and not ended):
                c.no(f"{where}: fired {_time(pair[0]) if not began else _time(pair[1])}")
            elif ended and ended < began:
                c.no(f"{where}: fired: one ends before it starts")
            else:
                alert["fired"].append(pair)
        morning["alerts"]["items"].append(alert)

    morning["waiting"], waiting_ids = [], set()
    for n, value in enumerate(c.items("", sent, "waiting", 60), 1):
        where = _named("waiting", n, value, "from")
        person = c.record(where, value, {"from": _text(200), "where": _text(200), "asks": _text(1000), "since": _time},
                          {"id": _row_id, "link": _link, "private": _flag})
        _once(c, where, person, waiting_ids, "two people waiting share this id; give each its own")
        morning["waiting"].append(person)

    if sent.get("handed") is not None:
        morning["handed"], handed_ids = [], set()
        for n, value in enumerate(c.items("", sent, "handed", 60), 1):
            where = _named("handed", n, value, "who", "what")
            thing = c.record(where, value, {"who": _text(200), "what": _text(1000), "since": _time},
                             {"id": _row_id, "expected": _text(100), "link": _link, "private": _flag})
            _once(c, where, thing, handed_ids, "two of these share this id; give each its own")
            morning["handed"].append(thing)

    if sent.get("prs") is not None:
        morning["prs"], pr_ids, on_it = [], set(), None
        for n, value in enumerate(c.items("", sent, "prs", 60), 1):
            where = _named("prs", n, value, "id", "title")
            row = _pr(c, where, value)
            _once(c, where, row, pr_ids, "two of these share this id; give each its own")
            if "need" in row and row["need"] not in ids:      # one not listed may still be carried onto the morning
                on_it = _carried_ids(date, morning) if on_it is None else on_it
                if row["need"] not in on_it:
                    c.no(f"{where}: need {row['need']} is not one of the needs of this morning")
            morning["prs"].append(row)

    tickets = sent.get("tickets")
    c.record("tickets", tickets, {}, parts=("changed", "stuck"))
    morning["tickets"], ticket_ids = {"changed": [], "stuck": []}, set()
    for key, more in (("changed", {"change": _text(1000)}), ("stuck", {"why": _text(1000), "days": _count})):
        for n, value in enumerate(c.items("tickets: ", tickets, key, 60) if isinstance(tickets, dict) else [], 1):
            where = _named("ticket", n, value, "id", "title")
            ticket = c.record(where, value, {"id": _text(64), "title": _text(300), **more}, {"link": _link, "private": _flag})
            _once(c, where, ticket, ticket_ids, "this ticket is listed twice; list it once, under changed or under stuck")
            morning["tickets"][key].append(ticket)
    return morning, c.problems


# ---- storage ----

def _file(date: str) -> Path:
    if _day(date) is None:      # nothing else is ever part of a path
        raise HTTPException(404, "there is no morning for that day")
    return DIR / f"{date}.json"


def _dates() -> list[str]:
    """The mornings there are, the latest first."""
    try:
        names = os.listdir(DIR)
    except FileNotFoundError:
        return []
    return sorted((n[:-5] for n in names if n.endswith(".json") and _day(n[:-5])), reverse=True)


def _load(date: str) -> dict | None:
    """The stored day, or None when there is none or it is damaged. Any other failure to read it is raised: a
    put that took it for absent would lose what the owner did."""
    try:
        record = json.loads(_file(date).read_text(encoding="utf-8"))
        if isinstance(record, dict) and isinstance(record.get("morning"), dict):
            return talk.upgrade(record)
    except FileNotFoundError:
        pass
    except (ValueError, KeyError, TypeError, AttributeError) as e:
        log.warning("the morning of %s is damaged: %s", date, e)
    return None


def _write(path: Path, value: dict) -> None:
    """Whole or not at all, and said when not: unlike statefile, nothing here may seem kept when it was not."""
    try:
        path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        handle, part = tempfile.mkstemp(dir=path.parent, suffix=".part")
        try:
            with os.fdopen(handle, "w", encoding="utf-8") as out:
                json.dump(value, out, ensure_ascii=False)
                out.flush()
                os.fsync(out.fileno())
            os.replace(part, path)
        finally:
            Path(part).unlink(missing_ok=True)
    except OSError as e:
        log.error("%s was not written: %s", path.name, e)
        raise HTTPException(500, "it could not be stored, so nothing was changed")


def _save(date: str, record: dict) -> None:
    _write(_file(date), record)


def _hiding() -> bool:
    """Whether private things are hidden. A setting that is there and cannot be read hides them: showing what was
    to be hidden is the mistake that cannot be taken back."""
    try:
        return json.loads(SETTINGS.read_text(encoding="utf-8"))["hide_private"] is not False
    except FileNotFoundError:
        return False
    except (OSError, ValueError, KeyError, TypeError) as e:
        log.warning("%s cannot be read, so private things stay hidden: %s", SETTINGS.name, e)
        return True


def _read(date: str) -> dict:
    record = _load(date)
    if record is None:
        if _file(date).exists():
            raise HTTPException(500, f"the stored morning of {date} is damaged; put it again")
        raise HTTPException(404, "there is no morning for that day")
    return record


def _book() -> talk.Book:
    return talk.Book(_dates(), _load)


def _talked(book: talk.Book, date: str, part: str, key: str) -> bool:
    return bool(book.said(book.run(date, part, key), part, key))


def _handled(date: str, book: talk.Book, part: str, key: str) -> bool:
    """Whether the assistant has dealt with the row on that day, and the owner has not written on it since. It is then
    off the page, and kept."""
    record, handled = book.day(date), False
    for message in talk.stored(record, part, key) if record else []:
        handled = message["by"] != "owner" and (handled or talk.handles(message))
    return handled


def _neighbours(book: talk.Book, date: str) -> tuple[str | None, str | None]:
    """The mornings before and after `date`."""
    return next((d for d in book.dates if d < date), None), next((d for d in reversed(book.dates) if d > date), None)


def _day_before(date: str, book: talk.Book) -> str | None:
    return next((d for d in book.dates if d < date and book.day(d)), None)


def _unfinished(record: dict) -> set[str]:
    """Those of the day's three that were not done."""
    return {one["id"] for one in record.get("three", []) if record["marks"].get(one["id"]) != "done"}


def _carried(date: str, morning: dict, book: talk.Book, same_day: dict | None) -> list[dict]:
    """The needs on the page besides those listed: what the day before put off or left of its three, and
    what a refresh must not take away, which is the day's three and what was ticked, talked about or sent back."""
    carried, have = [], {need["id"] for need in morning["needs"]}

    def keep(record, wanted):
        names = {s["id"]: s["name"] for s in record["morning"]["sources"]}
        for item in [*record["morning"]["needs"], *record["carried"]]:
            if item["id"] not in have and wanted(item["id"]):
                have.add(item["id"])
                carried.append({"source_name": names.get(item["source"], item["source"]), **item})

    older, newer = _neighbours(book, date)
    before = _day_before(date, book)
    if before:
        record = book.day(before)
        keep(record, lambda i: (record["marks"].get(i) == "tomorrow" or i in _unfinished(record)) and not _handled(before, book, "needs", i))
    if same_day:
        stays = {*same_day["marks"], *same_day.get("returned", []), *(one["id"] for one in same_day.get("three", []))}
        keep(same_day, lambda i: i in stays or _talked(book, date, "needs", i))
    elif newer and older and book.day(older):      # put between two days: it must not part what they share
        keep(book.day(older), lambda i: i in book.rows(newer)["needs"] and _talked(book, older, "needs", i))
    return carried


def _put_back(morning: dict, same_day: dict) -> None:
    """GET gives the day's three apart from the needs, so a morning that is read and sent back lacks them there. They
    are listed still, each in its place."""
    listed, before = {need["id"] for need in morning["needs"]}, same_day["morning"]["needs"]
    three = {one["id"] for one in same_day.get("three", [])}
    for at, need in enumerate(before):
        if need["id"] in three and need["id"] not in listed:
            morning["needs"].insert(at, need)


def _back(date: str, book: talk.Book) -> list[dict]:
    """What was being worked on before there were three, which goes back to the list of the latest morning."""
    if book.dates and date < book.dates[0]:
        return []
    done = {key for key, mark in (book.day(book.dates[0]) or {"marks": {}})["marks"].items() if mark == "done"} if book.dates else set()
    return [item for item in desk.earlier() if item["id"] not in done]


def _carried_ids(date: str, morning: dict) -> set[str]:
    """The needs that putting this morning adds to those it lists."""
    book, listed = _book(), {"needs": [need for need in morning["needs"] if "id" in need]}
    return {item["id"] for item in [*_carried(date, listed, book, book.day(date)), *_back(date, book)]}


def _kept(date: str, morning: dict, book: talk.Book, same_day: dict | None) -> dict[str, list[dict]]:
    """As _carried, for the other parts: rows this put does not list and that have a conversation to stay with."""
    now = talk.listed({"morning": morning, "carried": [], "kept": {}})
    older, newer = _neighbours(book, date)
    kept: dict[str, list[dict]] = {}
    for part in talk.PARTS[1:]:
        if same_day:
            rows = [(key, row) for key, row in book.rows(date)[part].items() if _talked(book, date, part, key)]
        elif older and newer:
            rows = [(key, row) for key, row in book.rows(older)[part].items()
                    if key in book.rows(newer)[part] and _talked(book, older, part, key)]
        else:
            rows = []
        kept[part] = [{**row, "id": key} for key, row in rows if key not in now[part]]
    return {part: rows for part, rows in kept.items() if rows}


def _prune() -> None:
    """Keep the last KEPT days. A conversation that goes on takes what was said on a day that goes into the next."""
    dates = _dates()
    for n in range(len(dates) - 1, KEPT - 1, -1):      # the oldest first, so that it is handed on and on
        old, after = _load(dates[n]), _load(dates[n - 1])
        if old and old["talk"] and after is None:
            continue      # nothing to hand it to until that day is put again: better one day too many
        if old and after:
            rows, moved = talk.listed(after), False
            items.number(talk.listed(old), _write)
            for part, on in talk.listed(old).items():
                for key, row in on.items():
                    if key not in rows[part]:
                        items.archive(part, key, row, dates[n], talk.stored(old, part, key), _write)
            for part, on in old["talk"].items():
                for key, messages in on.items():
                    if key in rows[part]:      # said on a day that is gone, it handles nothing now
                        talk.add(after, part, key, [{**m, "handled": False} if "handled" in m else m for m in messages])
                        moved = True
            if moved:
                _save(dates[n - 1], after)
        _file(dates[n]).unlink(missing_ok=True)


def _delivery(message: dict):
    """True or False, or None while it is on its way. One that was never heard back from was not delivered."""
    if message["id"] in _sending:
        return None
    return message.get("delivered") is True


def _as_shown(message: dict) -> dict:
    if message["by"] == "owner":
        return {**message, "delivered": _delivery(message)}
    return {**message, "seen": bool(message.get("seen")), "handled": talk.handles(message)}


def _unanswered(book: talk.Book) -> list[dict]:
    """The conversations in which the owner spoke last. "note" and "text" are that message, as they were named when
    each message was a note of its own."""
    found = []
    for run, part, key, said in book.conversations():
        last = said[-1][1]
        if last["by"] == "owner":
            found.append({"date": run[0], "part": part, "id": key, "what": talk.title(part, book.row(run, part, key)),
                          "messages": [_as_shown(m) for _, m in said], "note": last["id"], "text": last["text"],
                          "at": last["at"], "delivered": _delivery(last)})
    return sorted(found, key=lambda u: u["at"])


def _elsewhere(book: talk.Book) -> list[dict]:
    """Conversations with something new that the latest morning does not show: their rows are not on it."""
    return [{"date": run[0], "part": part, "id": key, "what": talk.title(part, book.row(run, part, key)),
             "private": book.private(run, part, key)}
            for run, part, key, said in book.conversations()
            if book.dates[0] not in run and not _handled(run[0], book, part, key) and any(m["by"] == "assistant" and not m.get("seen") for _, m in said)]


def _numbers(date: str, book: talk.Book) -> dict[str, dict[str, int]]:
    """{part: {id: number}} of a day's rows. The first ever are given in the order of the latest morning."""
    if date != book.dates[0] and items.given() == {"next": 1, "of": {}}:
        items.number(book.rows(book.dates[0]), _write)
    return items.number(book.rows(date), _write)


def _round_done(record: dict) -> bool:
    """Whether there are some of the three and all of them are done, so that the next may be chosen."""
    return bool(record.get("three")) and not _unfinished(record)


def _three_shown(date: str, needs: list[dict], book: talk.Book) -> dict:
    """The day's three, each with its row and its next step; what the assistant would have among them, while there is
    a free place on the latest morning; and those of the day before that were not done."""
    record, rows, before = book.day(date), {need["id"]: need for need in needs}, _day_before(date, book)
    three = [{**rows[one["id"]], "next": one["next"]} for one in record.get("three", []) if one["id"] in rows]
    free = date == book.dates[0] and (len(three) < THREE or _round_done(record))
    said = [one for one in record.get("suggested", []) if one["id"] in rows and one["id"] not in record["marks"]] if free else []
    left = [key for key in rows if key in _unfinished(book.day(before))] if before else []
    focus = record.get("focus") if date == book.dates[0] and record.get("focus") in _unfinished(record) else None
    return {"three": three, "focus": focus, "unfinished": {"date": before, "ids": left} if left else None,
            "suggested": [{**{k: rows[one["id"]][k] for k in ("id", "what", "private") if k in rows[one["id"]]}, "why": one["why"]} for one in said]}


def _view(date: str, book: talk.Book) -> dict:
    """One day as it is read: every row with its id, and the conversations of those that have one."""
    record = _read(date)
    numbers, said_on = _numbers(date, book), {}
    chosen_ids = {one["id"] for one in record.get("three", [])}

    def row(part, key, value):
        run = book.run(date, part, key)
        said = book.said(run, part, key)
        if said:
            said_on.setdefault(part, {})[key] = {"messages": [_as_shown(m) for _, m in said],
                                                 "handled": _handled(date, book, part, key)}
        private = value.get("private") or (bool(said) and book.private(run, part, key))
        return {**value, "id": key, **({"no": numbers[part][key]} if key in numbers[part] else {}), **({"private": True} if private else {})}

    def open_(part, values):
        """Those not handled. One of the three stays with them, as done. What was said on the others is still sent, for a
        page that is to say it, or has something half written there."""
        return [shown for shown, off in [(row(part, key, value), _handled(date, book, part, key) and not (part == "needs" and key in chosen_ids))
                                         for key, value in values] if not off]

    morning, rows, kept = record["morning"], {}, {}
    tickets = len(morning["tickets"]["changed"])
    for part in talk.PARTS:
        every, sent = list(book.rows(date)[part].items()), len(talk.sent_rows(morning, part))
        rows[part], kept[part] = open_(part, every[:sent]), open_(part, every[sent:])
    stuck = open_("tickets", list(book.rows(date)["tickets"].items())[tickets:len(talk.sent_rows(morning, "tickets"))])
    carried = kept.pop("needs")
    chosen = _three_shown(date, [*rows["needs"], *carried], book)
    links, damaged = [], []
    try:
        links = desk.links()
    except desk.Damaged:
        damaged.append("The links")
    above = {need["id"] for need in chosen["three"]}
    listed = lambda needs: [n for n in needs if n["id"] not in above]
    morning = {**morning, "needs": listed(rows["needs"]), "calendar": rows["calendar"], "waiting": rows["waiting"],
               "alerts": {**morning["alerts"], "items": rows["alerts"]},
               "tickets": {"changed": rows["tickets"][:len(rows["tickets"]) - len(stuck)], "stuck": stuck},
               **{part: rows[part] for part in ("handed", "prs") if part in morning}}
    return {"date": date, "latest": date == book.dates[0], "dates": book.dates, "morning": morning,
            "carried": listed(carried), **chosen, "links": links, "damaged": damaged, "kept": kept, "marks": record["marks"], "numbers": numbers["needs"],
            "talk": said_on,
            "elsewhere": _elsewhere(book), "unanswered": _unanswered(book), "hide_private": _hiding(),
            "notes": {}}      # for a tab still running the page from before conversations


def _without_private(view: dict) -> dict:
    """The page's view while private things are hidden. A private meeting keeps its time, so that the day's gaps stay
    true. Ticks and conversations go only with a row that is still there, and private_hidden says how many are not."""
    morning, hidden, there = view["morning"], 0, {part: set() for part in talk.PARTS}

    def open_(part, rows):
        nonlocal hidden
        kept = [row for row in rows if not row.get("private")]
        hidden += len(rows) - len(kept)
        there[part].update(row["id"] for row in kept)
        return kept

    needs, carried = open_("needs", morning["needs"]), open_("needs", view["carried"])
    shown, unfinished = open_("needs", view["three"]), view["unfinished"]
    ids = [key for key in unfinished["ids"] if key in there["needs"]] if unfinished else []
    chosen = {      # of one that is hidden, only that it is one of the three and whether it is done
        "three": [need if need in shown else {"private": True, "done": view["marks"].get(need["id"]) == "done"} for need in view["three"]],
        "suggested": [one for one in view["suggested"] if not one.get("private")],
        "focus": view["focus"] if view["focus"] in there["needs"] else None,
        "unfinished": {**unfinished, "ids": ids} if ids else None}
    calendar = [{"title": "Private", "start": e["start"], "end": e["end"], "private": True} if e.get("private") else e
                for e in morning["calendar"]]      # no id: one made from a title would tell of it
    hidden += sum(bool(e.get("private")) for e in morning["calendar"])
    there["calendar"].update(e["id"] for e in morning["calendar"] if not e.get("private"))
    kept = {part: open_(part, rows) for part, rows in view["kept"].items()}

    def shy(row):      # a row that is not private does not give a private need away
        return {k: v for k, v in row.items() if k != "need" or v in there["needs"]}

    kept["prs"] = [shy(row) for row in kept["prs"]]
    if "prs" in morning:
        morning = {**morning, "prs": [shy(row) for row in open_("prs", morning["prs"])]}
    morning = {**morning, "needs": needs, "calendar": calendar, "waiting": open_("waiting", morning["waiting"]),
               "alerts": {**morning["alerts"], "items": open_("alerts", morning["alerts"]["items"])},
               "tickets": {key: open_("tickets", rows) for key, rows in morning["tickets"].items()},
               **({"handed": open_("handed", morning["handed"])} if "handed" in morning else {})}
    return {**view, **chosen, "morning": morning, "carried": carried, "kept": kept, "unanswered": [], "private_hidden": hidden,
            "marks": {i: mark for i, mark in view["marks"].items() if i in there["needs"]},
            "numbers": {i: n for i, n in view["numbers"].items() if i in there["needs"]},
            "talk": {part: shown for part, on in view["talk"].items() if (shown := {i: said for i, said in on.items() if i in there[part]})},
            "elsewhere": [other for other in view["elsewhere"] if not other["private"]]}


def place(date: str, key: str) -> dict:
    """What /api/show points at: the day (the latest when `date` is empty) and the part of the row `key`, the needs
    looked through first. `hidden` when that row is not on the page now. A day or a row that is not there is a 404."""
    book = _book()
    if not date and not book.dates:
        raise HTTPException(404, "there is no morning yet")
    date = date or book.dates[0]
    if _day(date) is None:
        raise HTTPException(400, "date must look like 2026-12-29")
    _read(date)
    found = {"date": date, "latest": date == book.dates[0], "part": None, "hidden": False}
    if key:
        part = next((part for part in talk.PARTS if key in book.rows(date)[part]), None)
        if part is None:
            raise HTTPException(404, f"the morning of {date} has no row with that id")
        if _handled(date, book, part, key) and key not in {one["id"] for one in book.day(date).get("three", [])}:
            raise HTTPException(404, "that is handled, and off the page")
        private = book.rows(date)[part][key].get("private") or (
            _talked(book, date, part, key) and book.private(book.run(date, part, key), part, key))
        found.update(part=part, hidden=bool(private) and _hiding())
    return found


def _changed(date: str) -> None:
    comments._publish({"type": "morning", "date": date})


# ---- routes ----

@router.get("/api/morning")
async def mornings():
    return {"dates": _dates(), "hide_private": _hiding()}


@router.get("/api/morning/{date}")
async def one_morning(date: str, response: Response, all: bool = False):
    """`all` is for the assistant, which gets everything, marked. Without it, what is hidden is not sent."""
    book = _book()
    if date == "latest":
        if not book.dates:
            raise HTTPException(404, "there is no morning yet")
        date = book.dates[0]
    response.headers["Cache-Control"] = "no-store"      # nothing hidden later is to come back out of a cache
    view = _view(date, book)
    return view if all or not view["hide_private"] else _without_private(view)


def _refused(problems: list[str]) -> JSONResponse:
    more = len(problems) - PROBLEMS_SHOWN
    return JSONResponse({"detail": "the morning was not stored, and nothing was changed",
                         "problems": problems[:PROBLEMS_SHOWN] + ([f"and {more} more"] if more > 0 else [])}, status_code=422)


@router.put("/api/morning/{date}")
async def put_morning(date: str, request: Request):
    raw = bytearray()
    async for chunk in request.stream():
        raw += chunk
        if len(raw) > MAX_BYTES:
            raise HTTPException(413, f"a morning is at most {MAX_BYTES // 1024} KB: shorten its texts and lists")
    if _day(date) is None:
        return _refused(["the date in the address must look like 2026-12-29"])
    try:
        sent = json.loads(raw)
    except (ValueError, RecursionError):
        return _refused(["the body is not JSON"])
    morning, problems = check(sent, date)
    if problems:
        return _refused(problems)

    book = _book()
    if len(book.dates) >= KEPT and date < book.dates[KEPT - 1]:
        return _refused([f"date: {date} is older than the {KEPT} mornings that are kept"])
    same_day = book.day(date)
    if same_day is None and _file(date).exists():      # damaged: put aside, not written over
        os.replace(_file(date), DIR / f"{date}.damaged-{int(time.time())}")
        book = _book()
    if same_day:
        _put_back(morning, same_day)
    record = {"morning": morning, "carried": _carried(date, morning, book, same_day),
              "kept": _kept(date, morning, book, same_day), "marks": same_day["marks"] if same_day else {},
              **{key: same_day.get(key, []) if same_day else [] for key in ("returned", "three", "suggested")},
              "focus": same_day.get("focus") if same_day else None,
              "talk": same_day["talk"] if same_day else {}, "notes": {}}
    if not book.dates or date >= book.dates[0]:      # from when they were kept apart from the days: back to the list
        have = talk.listed(record)["needs"]
        back = _back(date, book)
        record["carried"] += [item for item in back if item["id"] not in have]
        record["returned"] = [*record["returned"], *(item["id"] for item in back)]
    if same_day:
        now = talk.listed(record)
        _numbers(date, book)      # one that is leaving has one, by which it can be found
        for part, rows in book.rows(date).items():
            for key, row in rows.items():
                if key not in now[part]:
                    items.archive(part, key, row, date, talk.stored(same_day, part, key), _write)
    _save(date, record)
    if not book.dates or date >= book.dates[0]:
        desk.forget_earlier()
    _prune()
    _changed(date)
    book = _book()
    return {"ok": True, "date": date, "carried": [item["id"] for item in record["carried"]],
            "numbers": _numbers(date, book)["needs"], "unanswered": _unanswered(book)}


@router.post("/api/morning/private")
async def hide_private(body: dict):
    """Hide what is private, or show it, on every device."""
    hide = body.get("hide")
    if not isinstance(hide, bool):
        raise HTTPException(400, "hide must be true or false")
    _write(SETTINGS, {"hide_private": hide})
    comments._publish({"type": "morning", "hide_private": hide})      # said, so that a page hides before it reads again
    return {"ok": True, "hide_private": hide}


def _part(body: dict) -> str:
    part = body.get("part") or "needs"      # as it was when only needs could be written on
    if part not in talk.PARTS:
        raise HTTPException(400, f"part must be one of {', '.join(talk.PARTS)}")
    return part


def _row(body: dict, book: talk.Book) -> tuple[str, str, str]:
    """(date, part, id) of the row the page means, which is on that day."""
    date, part, key = body.get("date"), _part(body), body.get("id")
    if _day(date) is None:
        raise HTTPException(400, "date must look like 2026-12-29")
    _read(date)
    if not isinstance(key, str) or key not in book.rows(date)[part]:
        raise HTTPException(404, f"the morning of {date} has no thing with that id in {part}")
    return date, part, key


def _said(body: dict) -> str:
    text = body.get("text")
    text = text.strip() if isinstance(text, str) else ""
    wrong = _text(TEXT_CAP)(text)
    if wrong:
        raise HTTPException(413 if len(text) > TEXT_CAP else 400, f"text {wrong}")
    return text


def _say(book: talk.Book, run: list[str], part: str, key: str, message: dict) -> None:
    """Stored in the latest day of the run, which is where the conversation now is."""
    record = book.day(run[0])
    if (len(talk.stored(record, part, key)) >= MESSAGES_MAX
            or sum(len(m) for on in record["talk"].values() for m in on.values()) >= DAY_MESSAGES_MAX):
        raise HTTPException(429, "there are too many messages on this")
    talk.add(record, part, key, [message])
    _save(run[0], record)


@router.post("/api/morning/mark")
async def mark(body: dict):
    wanted = body.get("mark")
    if wanted not in (*MARKS, "none"):
        raise HTTPException(400, "mark must be done, tomorrow or none")
    book = _book()
    date, part, key = _row(body, book)
    if part != "needs":
        raise HTTPException(400, "only needs can be ticked")
    if date != book.dates[0]:
        raise HTTPException(409, "there is a later morning: this can only be done on the latest one")
    record = book.day(date)
    if wanted == "none":
        record["marks"].pop(key, None)
    else:
        record["marks"][key] = wanted
        if wanted == "tomorrow":
            _leave(record, key)
        _put_down(record, key)
    _save(date, record)
    _changed(date)
    return {"ok": True}


# ---- the day's three ----

def _owner_only(request: Request) -> None:
    if getattr(request.state, "role", None) == "assistant":
        raise HTTPException(403, "only the owner can do this")


def _need_today(ident, book: talk.Book) -> tuple[str, str]:
    """(the latest morning, the id of a need on it)"""
    if not book.dates:
        raise HTTPException(404, "there is no morning yet")
    date, _, key = _row({"id": ident, "date": book.dates[0]}, book)
    return date, key


def _step(body: dict, key: str) -> str:
    text = body.get(key) or ""
    wrong = text and _text(STEP_CAP)(text)
    if wrong or not isinstance(text, str):
        raise HTTPException(400, f"{key} {wrong or 'must be text'}")
    return text.strip()


def _put_down(record: dict, key: str) -> None:
    if record.get("focus") == key:
        record["focus"] = None


def _leave(record: dict, key: str) -> None:
    """Out of the three, into the list, which a refresh of the day does not take it off."""
    if any(one["id"] == key for one in record.get("three", [])):
        record["three"] = [one for one in record["three"] if one["id"] != key]
        record["returned"] = [*record.get("returned", []), key]
        _put_down(record, key)


@router.post("/api/morning/three")
async def three(body: dict, request: Request):
    """The owner marking a need as one of the three to be done today: {id}, and with three already {id, replace: 1 to 3},
    which of them goes back to the list. Once all are done the next one marked begins anew, as {clear: true} does: the
    done ones are then in the list. Of one of the three: {id, next} its next step, {id, done: true}, and from the
    owner {id, back: true} and {id, focus: true}, which makes it the one in hand, or false, which puts it down."""
    book = _book()
    if body.get("clear") is True:
        _owner_only(request)
        if not book.dates:
            raise HTTPException(404, "there is no morning yet")
        _read(book.dates[0])
        record = book.day(book.dates[0])
        if not _round_done(record):
            raise HTTPException(409, "not all of today's three are done")
        record["three"] = []
        _save(book.dates[0], record)
        _changed(book.dates[0])
        return {"ok": True}
    date, key = _need_today(body.get("id"), book)
    record, replace = book.day(date), body.get("replace")
    chosen = record.setdefault("three", [])
    one = next((one for one in chosen if one["id"] == key), None)
    if any(body.get(change) for change in ("back", "done")) or "next" in body or "focus" in body:
        if one is None:
            raise HTTPException(404, "that is not one of today's three")
        if body.get("back") is True:
            _owner_only(request)
            _leave(record, key)
        elif body.get("done") is True:
            record["marks"][key] = "done"
            _put_down(record, key)
        elif "focus" in body:
            _owner_only(request)
            if body["focus"] is True:
                if record["marks"].get(key) == "done":
                    raise HTTPException(409, "that is done")
                record["focus"] = key
            else:
                _put_down(record, key)
        else:
            one["next"] = _step(body, "next")
    else:
        _owner_only(request)
        if one:
            raise HTTPException(409, "that is one of today's three already")
        if _round_done(record):
            chosen.clear()
            replace = None
        if replace is not None and (type(replace) is not int or not 1 <= replace <= len(chosen)):
            raise HTTPException(400, "replace must be the place of one of the three, from 1")
        if replace is None and len(chosen) >= THREE:
            raise HTTPException(409, "there are three already: say which goes back to the list")
        new = {"id": key, "next": ""}
        if replace is None:
            chosen.append(new)
        else:
            old = chosen[replace - 1]["id"]
            chosen[replace - 1] = new
            _put_down(record, old)
            record["returned"] = [*record.get("returned", []), old]
        record["marks"].pop(key, None)
        record["suggested"] = [said for said in record.get("suggested", []) if said["id"] != key]
    _save(date, record)
    _changed(date)
    return {"ok": True}


@router.post("/api/morning/suggest")
async def suggest(body: dict):
    """Which needs the assistant would have among the three, {ids: [{id, why}]}, instead of what it said before. Only the
    owner marks one. {not_now: id} is the owner's no to one of them."""
    book, ids = _book(), body.get("ids")
    if not book.dates:
        raise HTTPException(404, "there is no morning yet")
    date = book.dates[0]
    _read(date)
    record = book.day(date)
    if body.get("not_now"):
        said = [one for one in record.get("suggested", []) if one["id"] != body["not_now"]]
    else:
        if not isinstance(ids, list) or len(ids) > THREE or not all(isinstance(one, dict) for one in ids):
            raise HTTPException(400, f"ids must be a list of at most {THREE}, each {{id, why}}")
        said = [{"id": _need_today(one.get("id"), book)[1], "why": _step(one, "why")} for one in ids]
        if len({one["id"] for one in said}) < len(said):
            raise HTTPException(400, "each can be suggested once")
        for one in said:
            if one["id"] in record["marks"] or any(one["id"] == chosen["id"] for chosen in record.get("three", [])):
                raise HTTPException(409, f"{one['id']} is one of the three, done or put off already")
    record["suggested"] = said
    _save(date, record)
    _changed(date)
    return {"ok": True}


@router.post("/api/morning/link")
async def link(body: dict):
    """One of the links at the top: {name, link} adds it, {id, name, link} changes it, {id, remove: true} takes it off."""
    try:
        links = desk.links()
    except desk.Damaged as e:
        raise HTTPException(500, f"the links cannot be read ({e} is damaged), so nothing was changed")
    ident, book = body.get("id"), _book()
    at = next((n for n, one in enumerate(links) if one["id"] == ident), None)
    if ident is not None and at is None:
        raise HTTPException(404, "there is no link with that id")
    if body.get("remove") is True:
        if at is None:
            raise HTTPException(400, "id is missing")
        links.pop(at)
    else:
        name, address = (value.strip(" ") if isinstance(value, str) else value for value in (body.get("name"), body.get("link")))
        for key, wrong in (("name", _text(100)(name)), ("link", _text(2000)(address))):
            if wrong:
                raise HTTPException(400, f"{key} {wrong}")
        if not desk.ADDRESS.fullmatch(address):
            raise HTTPException(400, "link must start with http:, https:, slack:, mailto:, doc: (a document of this writer) or be a path "
                                     "here, like /some-app/start")
        if at is None and len(links) >= desk.LINKS_MAX:
            raise HTTPException(400, f"there are {desk.LINKS_MAX} links already")
        one = {"id": ident or uuid.uuid4().hex[:12], "name": name, "link": address}
        if at is None:
            links.append(one)
        else:
            links[at] = one
        ident = one["id"]
    _write(desk.LINKS, {"links": links})
    if book.dates:
        _changed(book.dates[0])
    return {"ok": True, "id": ident}


@router.get("/api/morning/item/{number}")
async def one_item(number: int):
    """An item by its number, on the page or off it, for the assistant: its row as it last was, the days it was on and all
    that was said on it. `where` is page, off (handled, or no longer listed) or archive (on no stored day any more)."""
    book = _book()
    if book.dates:
        _numbers(book.dates[0], book)
    for part, key in items.named(number):
        held = items.archived(number) or {"messages": []}
        days = [date for date in book.dates if key in book.rows(date)[part]]
        if not days and "row" not in held:
            continue
        said = {m["id"]: m for m in held["messages"]}
        for date in days:
            said.update({m["id"]: m for m in talk.stored(book.day(date), part, key)})
        handled = bool(days) and _handled(days[0], book, part, key)
        row = book.rows(days[0])[part][key] if days else held["row"]
        return {"number": number, "part": part, "id": key, "what": talk.title(part, row), "row": row, "days": days,
                "last": days[0] if days else held["last"], "handled": handled,
                "where": "archive" if not days else "page" if days[0] == book.dates[0] and not handled else "off",
                "mark": book.day(days[0])["marks"].get(key) if days and part == "needs" else None,
                "messages": [_as_shown(m) for m in sorted(said.values(), key=lambda m: m["at"])]}
    raise HTTPException(404, f"there is no item with the number {number}")


@router.post("/api/morning/handled")
async def unhandle(body: dict):
    """Take "handled" off a row, which puts it back in its place: {date, part, id, handled: false}, or {number,
    handled: false} for the last day it was on."""
    if body.get("handled") is not False:
        raise HTTPException(400, "handled can only be false here: the assistant sets it, with a message")
    book, number = _book(), body.get("number")
    if number is not None:
        there = [(date, part, key) for part, key in items.named(number) for date in book.dates if key in book.rows(date)[part]]
        if not there:
            raise HTTPException(404, f"no stored morning has an item with the number {number}")
        body = dict(zip(("date", "part", "id"), there[0]))
    date, part, key = _row(body, book)
    record = book.day(date)
    for message in talk.stored(record, part, key):
        if talk.handles(message):
            message["undone"] = time.time()
            if part == "needs" and any(one["id"] == key for one in record.get("three", [])):
                record["marks"].pop(key, None)
    _save(date, record)
    _changed(date)
    return {"ok": True}


@router.post("/api/morning/seen")
async def seen(body: dict):
    """The page saying which of the assistant's messages have been on the owner's screen."""
    ids = body.get("messages")
    if not isinstance(ids, list) or len(ids) > DAY_MESSAGES_MAX or not all(isinstance(i, str) for i in ids):
        raise HTTPException(400, "messages must be a list of message ids")
    book = _book()
    date, part, key = _row(body, book)
    changed = False
    for day in book.run(date, part, key):
        record = book.day(day)
        fresh = [m for m in (talk.stored(record, part, key) if record else [])
                 if m["id"] in ids and m["by"] == "assistant" and not m.get("seen")]
        for message in fresh:
            message["seen"] = True
        if fresh:
            _save(day, record)
            changed = True
    if changed:
        _changed(date)
    return {"ok": True}


def _tell(date: str, part: str, key: str, ident: str, text: str) -> None:
    """Hand a message to the assistant off the request path, as a comment is, and record whether it got there."""
    _sending.add(ident)
    sent = asyncio.get_running_loop().run_in_executor(None, comments._deliver, text)
    sent.add_done_callback(lambda done: _told(date, part, key, ident, not done.cancelled() and done.result()))


def _told(date: str, part: str, key: str, ident: str, delivered: bool) -> None:
    """On the loop, so that nothing else is between the read and the write."""
    _sending.discard(ident)
    record = _load(date)
    for message in talk.stored(record, part, key) if record else []:
        if message["id"] == ident:
            message["delivered"] = delivered
            _save(date, record)
    _changed(date)


@router.post("/api/morning/note")
async def note(body: dict):
    """The owner's message on a row, of any day it is on."""
    text = _said(body)
    book = _book()
    date, part, key = _row(body, book)
    run = book.run(date, part, key)
    before = [m for _, m in book.said(run, part, key)]
    entry = {"id": uuid.uuid4().hex[:12], "by": "owner", "text": text, "at": time.time(), "delivered": False}
    _say(book, run, part, key, entry)
    told = talk.message(run[0], part, key, book.row(run, part, key), before, entry, REPLY_URL)
    _tell(run[0], part, key, entry["id"], told)
    _changed(run[0])
    return {"ok": True, "id": entry["id"]}


@router.post("/api/morning/reply")
async def reply(body: dict):
    """The assistant's message on a row, whether or not the owner wrote first. A date is where to look for the row;
    the message goes where the conversation now is."""
    text = _said(body)
    part, key, date = _part(body), body.get("id"), body.get("date")
    handled, about = body.get("handled", False), body.get("note")
    if not isinstance(handled, bool):
        raise HTTPException(400, "handled must be true or false")
    if date not in (None, "") and _day(date) is None:
        raise HTTPException(400, "date must look like 2026-12-29")
    book = _book()
    if not isinstance(key, str):
        raise HTTPException(404, "there is no thing with that id")
    if date not in book.dates or key not in book.rows(date)[part]:
        date = next((d for d in book.dates if key in book.rows(d)[part]), None)
        if date is None:
            raise HTTPException(404, f"no morning has a thing with that id in {part}")
    run = book.run(date, part, key)
    if about is not None and not any(m["id"] == about and m["by"] == "owner" for _, m in book.said(run, part, key)):
        raise HTTPException(404, "there is no note with that id on this thing")
    entry = {"id": uuid.uuid4().hex[:12], "by": "assistant", **personas.signature(), "text": text, "at": time.time(), "seen": False,
             **({"handled": True} if handled else {})}
    if handled and part == "needs":
        record = book.day(run[0])
        if any(one["id"] == key for one in record.get("three", [])):
            record["marks"][key] = "done"
            _put_down(record, key)
        elif record["marks"].get(key) == "tomorrow":
            record["marks"].pop(key)
    _say(book, run, part, key, entry)
    _changed(run[0])
    return {"ok": True, "id": entry["id"], "date": run[0]}


if features.FEATURES["morning"].offered:      # a guest or a school instance has no such routes at all
    registry.route(router)
