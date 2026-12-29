"""Morning: one page a day of what needs the owner, which the assistant fills in.

Each day is <state dir>/mornings/<date>.json: the morning as the assistant put it, and beside it what the owner did
on it (ticks and notes) and the things carried over. A put only ever replaces the morning, so a second one the same
day keeps what the owner did.

A thing put off (marked tomorrow) is carried into the next morning when that is put, whether or not the assistant
lists it again. Marks and notes go on the latest morning only, so a day that is carried from no longer changes.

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

import siteconfig

from . import comments, features, registry

log = logging.getLogger("vessel-writer.morning")

DIR = siteconfig.STATE_DIR / "mornings"
SETTINGS = siteconfig.STATE_DIR / "morning.json"
KEPT = 60
MAX_BYTES = 256 * 1024       # one morning as sent
NEEDS_MAX = 5
AHEAD_DAYS = 2               # a date further ahead than this is a mistake, and would stay the latest for ever
NOTES_MAX = 20               # notes on one thing, and answers under one note
NOTE_CAP = 2000
UNANSWERED_IN = 7            # mornings looked through for notes nobody has answered
PROBLEMS_SHOWN = 30
REQUIRED_SOURCES = ("calendar", "email", "tickets", "alerts")
MARKS = ("done", "tomorrow")
REPLY_URL = f"http://127.0.0.1:{os.environ.get('WRITER_PORT') or 8791}/api/morning/reply"

DAY = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")
TIME = re.compile(r"([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(?::[0-9]{2})?)(?:\.[0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})")
ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:#/-]{0,63}")
LINK = re.compile(r"(?:https?:|slack:|mailto:)[^\s\x00-\x1f\x7f]+|doc:[^\x00-\x1f\x7f]+", re.IGNORECASE)

router = APIRouter()
_sending: set[str] = set()      # ids of the notes that are on their way to the assistant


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
            if key not in known:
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


def check(sent, date: str) -> tuple[dict, list[str]]:
    """(the morning as it is stored, what is wrong with it). Nothing is stored when anything is."""
    c = _Check()
    if not isinstance(sent, dict):
        return {}, ["the morning must be a JSON object"]
    morning = c.record("the morning", sent, {"date": _text(10), "summary": _text(1000), "generated": _time},
                       parts=("sources", "needs", "calendar", "alerts", "waiting", "tickets"))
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

    morning["calendar"] = []
    for n, value in enumerate(c.items("", sent, "calendar", 60), 1):
        where = _named("calendar", n, value, "title")
        meeting = c.record(where, value, {"title": _text(300), "start": _time, "end": _time},
                           {"prep": _text(1000), "optional": _flag, "link": _link, "private": _flag})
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
    morning["alerts"]["items"] = []
    for n, value in enumerate(c.items("alerts: ", alerts, "items", 60) if isinstance(alerts, dict) else [], 1):
        where = _named("alert", n, value, "name", "id")
        alert = c.record(where, value, {"id": _text(64), "name": _text(300), "note": _text(1000), "severity": _severity},
                         {"week": _count, "link": _link, "private": _flag}, parts=("fired",))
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

    morning["waiting"] = []
    for n, value in enumerate(c.items("", sent, "waiting", 60), 1):
        morning["waiting"].append(c.record(_named("waiting", n, value, "from"), value,
                                           {"from": _text(200), "where": _text(200), "asks": _text(1000), "since": _time},
                                           {"link": _link, "private": _flag}))

    tickets = sent.get("tickets")
    c.record("tickets", tickets, {}, parts=("changed", "stuck"))
    morning["tickets"] = {"changed": [], "stuck": []}
    for key, more in (("changed", {"change": _text(1000)}), ("stuck", {"why": _text(1000), "days": _count})):
        for n, value in enumerate(c.items("tickets: ", tickets, key, 60) if isinstance(tickets, dict) else [], 1):
            morning["tickets"][key].append(c.record(_named("ticket", n, value, "id", "title"), value,
                                                    {"id": _text(64), "title": _text(300), **more},
                                                    {"link": _link, "private": _flag}))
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
    except FileNotFoundError:
        return None
    except ValueError as e:
        log.warning("the morning of %s is damaged: %s", date, e)
        return None
    return record if isinstance(record, dict) and isinstance(record.get("morning"), dict) else None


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


def _things(record: dict) -> list[dict]:
    return [*record["morning"]["needs"], *record["carried"]]


def _carried(morning: dict, same_day: dict | None, day_before: dict | None) -> list[dict]:
    """What is on the page besides what was listed: what the day before put off, and, on a second put the same
    day, what the owner had ticked or written on, which a refresh must not take away."""
    carried, have = [], {need["id"] for need in morning["needs"]}

    def keep(record, wanted):
        names = {s["id"]: s["name"] for s in record["morning"]["sources"]}
        for item in _things(record):
            if item["id"] not in have and wanted(item["id"]):
                have.add(item["id"])
                carried.append({"source_name": names.get(item["source"], item["source"]), **item})

    if day_before:
        keep(day_before, lambda i: day_before["marks"].get(i) == "tomorrow")
    if same_day:
        keep(same_day, lambda i: i in same_day["marks"] or i in same_day["notes"])
    return carried


def _delivery(note: dict):
    """True or False, or None while it is on its way. One that was never heard back from was not delivered."""
    if note["id"] in _sending:
        return None
    return note["delivered"] is True


def _unanswered(dates: list[str]) -> list[dict]:
    found = []
    for date in dates[:UNANSWERED_IN]:
        record = _load(date)
        if record is None:
            continue
        what = {item["id"]: item["what"] for item in _things(record)}
        found += [{"date": date, "id": item, "what": what.get(item, ""), "note": n["id"], "text": n["text"],
                   "at": n["at"], "delivered": _delivery(n)}
                  for item, notes in record["notes"].items() for n in notes if not n["replies"]]
    return found


def _view(date: str, dates: list[str]) -> dict:
    record = _read(date)
    notes = {item: [{**n, "delivered": _delivery(n)} for n in said] for item, said in record["notes"].items()}
    return {"date": date, "latest": date == dates[0], "dates": dates, "morning": record["morning"],
            "carried": record["carried"], "marks": record["marks"], "notes": notes, "unanswered": _unanswered(dates),
            "hide_private": _hiding()}


def _without_private(view: dict) -> dict:
    """The page's view while private things are hidden. A private meeting keeps its time, so that the day's gaps stay
    true. Ticks and notes go only with a thing that is still there, and private_hidden says how many are not."""
    morning, hidden = view["morning"], 0

    def open_(items):
        nonlocal hidden
        kept = [item for item in items if not item.get("private")]
        hidden += len(items) - len(kept)
        return kept

    needs, carried = open_(morning["needs"]), open_(view["carried"])
    there = {item["id"] for item in [*needs, *carried]}
    calendar = [{"title": "Private", "start": e["start"], "end": e["end"], "private": True} if e.get("private") else e
                for e in morning["calendar"]]
    hidden += sum(bool(e.get("private")) for e in morning["calendar"])
    morning = {**morning, "needs": needs, "calendar": calendar, "waiting": open_(morning["waiting"]),
               "alerts": {**morning["alerts"], "items": open_(morning["alerts"]["items"])},
               "tickets": {key: open_(items) for key, items in morning["tickets"].items()}}
    return {**view, "morning": morning, "carried": carried, "unanswered": [], "private_hidden": hidden,
            **{key: {i: value for i, value in view[key].items() if i in there} for key in ("marks", "notes")}}


def _changed(date: str) -> None:
    comments._publish({"type": "morning", "date": date})


# ---- routes ----

@router.get("/api/morning")
async def mornings():
    return {"dates": _dates(), "hide_private": _hiding()}


@router.get("/api/morning/{date}")
async def one_morning(date: str, response: Response, all: bool = False):
    """`all` is for the assistant, which gets everything, marked. Without it, what is hidden is not sent."""
    dates = _dates()
    if date == "latest":
        if not dates:
            raise HTTPException(404, "there is no morning yet")
        date = dates[0]
    response.headers["Cache-Control"] = "no-store"      # nothing hidden later is to come back out of a cache
    view = _view(date, dates)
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

    dates = _dates()
    if len(dates) >= KEPT and date < dates[KEPT - 1]:
        return _refused([f"date: {date} is older than the {KEPT} mornings that are kept"])
    same_day = _load(date)
    day_before = next((r for d in dates if d < date and (r := _load(d))), None)
    record = {"morning": morning, "carried": _carried(morning, same_day, day_before),
              "marks": same_day["marks"] if same_day else {}, "notes": same_day["notes"] if same_day else {}}
    _save(date, record)
    for old in _dates()[KEPT:]:
        _file(old).unlink(missing_ok=True)
    _changed(date)
    return {"ok": True, "date": date, "carried": [item["id"] for item in record["carried"]],
            "unanswered": _unanswered(_dates())}


@router.post("/api/morning/private")
async def hide_private(body: dict):
    """Hide what is private, or show it, on every device."""
    hide = body.get("hide")
    if not isinstance(hide, bool):
        raise HTTPException(400, "hide must be true or false")
    _write(SETTINGS, {"hide_private": hide})
    comments._publish({"type": "morning", "hide_private": hide})      # said, so that a page hides before it reads again
    return {"ok": True, "hide_private": hide}


def _thing(body: dict, latest_only: bool) -> tuple[str, dict, dict]:
    """(date, stored day, the thing) that a mark, a note or an answer is about."""
    date = body.get("date")
    if _day(date) is None:
        raise HTTPException(400, "date must look like 2026-12-29")
    record = _read(date)
    if latest_only and date != _dates()[0]:
        raise HTTPException(409, "there is a later morning: this can only be done on the latest one")
    item = next((i for i in _things(record) if i["id"] == body.get("id")), None)
    if item is None:
        raise HTTPException(404, f"the morning of {date} has no thing with that id")
    return date, record, item


def _said(body: dict) -> str:
    text = body.get("text")
    text = text.strip() if isinstance(text, str) else ""
    wrong = _text(NOTE_CAP)(text)
    if wrong:
        raise HTTPException(413 if len(text) > NOTE_CAP else 400, f"text {wrong}")
    return text


@router.post("/api/morning/mark")
async def mark(body: dict):
    wanted = body.get("mark")
    if wanted not in (*MARKS, "none"):
        raise HTTPException(400, "mark must be done, tomorrow or none")
    date, record, item = _thing(body, latest_only=True)
    if wanted == "none":
        record["marks"].pop(item["id"], None)
    else:
        record["marks"][item["id"]] = wanted
    _save(date, record)
    _changed(date)
    return {"ok": True}


def _note_message(date: str, item: dict, note: dict) -> str:
    owner = comments.OWNER
    return "\n".join([
        f"{owner} wrote a note on one thing in the Morning page of {date}.", comments.QUOTE_NOTE,
        "", "The thing:", comments._words(item["what"], 1200),
        "", f"{owner} wrote:", comments._words(note["text"], 4000),
        "", f'Answer on the page, not in chat: use the morning_reply tool (date {date}, id {item["id"]}, '
            f'note {note["id"]}), or post your reply with:',
        comments.curl_command(REPLY_URL, {"date": date, "id": item["id"], "note": note["id"], "text": "<your reply>"})])


def _tell(date: str, item: dict, note: dict) -> None:
    """Hand the note to the assistant off the request path, as a comment is, and record whether it got there."""
    message = comments._clip(_note_message(date, item, note), comments.MESSAGE_CAP)
    _sending.add(note["id"])
    sent = asyncio.get_running_loop().run_in_executor(None, comments._deliver, message)
    sent.add_done_callback(lambda done: _told(date, item["id"], note["id"], not done.cancelled() and done.result()))


def _told(date: str, item: str, note_id: str, delivered: bool) -> None:
    """On the loop, so that nothing else is between the read and the write."""
    _sending.discard(note_id)
    record = _load(date)
    for note in (record or {}).get("notes", {}).get(item, []):
        if note["id"] == note_id:
            note["delivered"] = delivered
            _save(date, record)
    _changed(date)


@router.post("/api/morning/note")
async def note(body: dict):
    text = _said(body)
    date, record, item = _thing(body, latest_only=True)
    said = record["notes"].setdefault(item["id"], [])
    if len(said) >= NOTES_MAX:
        raise HTTPException(429, "there are too many notes on this")
    entry = {"id": uuid.uuid4().hex[:12], "text": text, "at": time.time(), "delivered": False, "replies": []}
    said.append(entry)
    _save(date, record)
    _tell(date, item, entry)
    _changed(date)
    return {"ok": True, "id": entry["id"]}


@router.post("/api/morning/reply")
async def reply(body: dict):
    text = _said(body)
    date, record, item = _thing(body, latest_only=False)      # an answer may come after the next morning
    said = next((n for n in record["notes"].get(item["id"], []) if n["id"] == body.get("note")), None)
    if said is None:
        raise HTTPException(404, "there is no note with that id on this thing")
    if len(said["replies"]) >= NOTES_MAX:
        raise HTTPException(429, "there are too many answers under this note")
    entry = {"id": uuid.uuid4().hex[:12], "text": text, "at": time.time()}
    said["replies"].append(entry)
    _save(date, record)
    _changed(date)
    return {"ok": True, "id": entry["id"]}


if features.FEATURES["morning"].offered:      # a guest or a school instance has no such routes at all
    registry.route(router)
