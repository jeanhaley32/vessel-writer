"""The conversations on the Morning page's rows (extensions/morning.py).

Every row has one, addressed by its part and an id. A meeting or a person waiting need not be given an id: one is
made from what does not change from day to day. Two rows of a part never share an address (see listed).

A message is stored once, in the day it was said on, under talk[part][id]. The conversation a row shows is all that
was said on it over the unbroken run of mornings that list it. So nothing is moved or copied when a morning is put,
and nothing can be lost or doubled by it: the next morning that lists the row shows the conversation, and one that
does not leaves it on the days it was on. What is said after a day has passed is stored on the latest day of the run.
"""
from __future__ import annotations

import hashlib
from datetime import datetime, timezone

from . import comments

PARTS = ("needs", "calendar", "alerts", "waiting", "tickets", "handed", "prs")
KINDS = {"needs": "thing that needs them", "calendar": "meeting", "alerts": "alert", "waiting": "person waiting",
         "tickets": "ticket", "handed": "thing somebody else has", "prs": "open pull request of theirs"}
GROUPS = {"comments": "Comments to address", "ready": "Ready to merge", "review": "Waiting on review", "draft": "Drafts"}
EARLIER = 6      # messages before the newest that go to the assistant with it


# ---- addresses ----

def _plain(text) -> str:
    return " ".join(str(text).split()).casefold()


def _derived(part: str, row: dict) -> str:
    """An address for a row that was given none. A meeting is its title and the clock time it starts, so that one
    held every day keeps its conversation; a person waiting is who, where and the moment they asked,
    and a thing somebody else has is who and what."""
    if part == "calendar":
        same = [_plain(row["title"]), row["start"][11:16]]
    elif part == "waiting":
        since = datetime.fromisoformat(row["since"].replace("Z", "+00:00")).astimezone(timezone.utc)
        same = [_plain(row["from"]), _plain(row["where"]), since.strftime("%Y-%m-%dT%H:%M")]
    elif part == "handed":
        same = [_plain(row["who"]), _plain(row["what"])]
    else:
        same = [_plain(row.get("id", ""))]
    return "~" + hashlib.sha256("\x1f".join(same).encode()).hexdigest()[:12]


def _apart(wanted: str, taken: dict) -> str:
    key, n = wanted, 1
    while key in taken:
        n += 1
        key = f"{wanted}~{n}"
    return key


def sent_rows(morning: dict, part: str) -> list[dict]:
    """The rows of a part as the morning lists them."""
    if part == "alerts":
        return morning["alerts"]["items"]
    if part == "tickets":
        return [*morning["tickets"]["changed"], *morning["tickets"]["stuck"]]
    return morning.get(part, [])      # a morning need not have "handed"


def listed(record: dict) -> dict[str, dict[str, dict]]:
    """{part: {id: row}} of one day, in the order of the morning's rows followed by the rows the day kept. Given ids
    are taken first. Rows that would share one, which a new morning is refused for and identical meetings without ids
    do, are set apart by a number."""
    found = {}
    for part in PARTS:
        rows = [*sent_rows(record["morning"], part), *(record["carried"] if part == "needs" else record["kept"].get(part, []))]
        given, taken = {}, {}
        for n, row in enumerate(rows):
            if row.get("id"):
                given[n] = _apart(row["id"], taken)
                taken[given[n]] = True
        out = {}
        for n, row in enumerate(rows):
            key = given.get(n)
            if key is None:
                key = _apart(_derived(part, row), taken)
                taken[key] = True
            out[key] = row
        found[part] = out
    return found


# ---- what is stored ----

def upgrade(record: dict) -> dict:
    """A day as it is used here. Notes and their answers, as they were stored before there were conversations, are
    read as messages of the need they were on; nothing of them is dropped. "notes" stays, empty, so that the writer
    from before can still open the day."""
    talk = record.setdefault("talk", {})
    record.setdefault("kept", {})
    for item, notes in (record.get("notes") or {}).items():
        said = talk.setdefault("needs", {}).setdefault(item, [])
        have = {m["id"] for m in said}
        for note in notes:
            if note["id"] not in have:
                said.append({"id": note["id"], "by": "owner", "text": note["text"], "at": note["at"],
                             "delivered": note.get("delivered") is True})
            said += [{"id": r["id"], "by": "assistant", "text": r["text"], "at": r["at"], "seen": True}
                     for r in note.get("replies", []) if r["id"] not in have]
        said.sort(key=lambda m: m["at"])
    record["notes"] = {}
    return record


def stored(record: dict, part: str, key: str) -> list[dict]:
    return record["talk"].get(part, {}).get(key, [])


def add(record: dict, part: str, key: str, messages: list[dict]) -> None:
    """Into a day, each message once."""
    said = record["talk"].setdefault(part, {}).setdefault(key, [])
    have = {m["id"] for m in said}
    said += [m for m in messages if m["id"] not in have]
    said.sort(key=lambda m: m["at"])


def handles(message: dict) -> bool:
    return bool(message.get("handled")) and not message.get("undone")


class Book:
    """The mornings, latest first, each read once for the request that asks."""

    def __init__(self, dates: list[str], load):
        self.dates, self._load = dates, load
        self._days: dict = {}
        self._rows: dict = {}

    def day(self, date: str) -> dict | None:
        if date not in self._days:
            self._days[date] = self._load(date)
        return self._days[date]

    def rows(self, date: str) -> dict[str, dict[str, dict]]:
        if date not in self._rows:
            record = self.day(date)
            self._rows[date] = listed(record) if record else {part: {} for part in PARTS}
        return self._rows[date]

    def run(self, date: str, part: str, key: str) -> list[str]:
        """The mornings around `date`, latest first, that list the row without a break."""
        if date not in self.dates or key not in self.rows(date)[part]:
            return [date]
        first = last = self.dates.index(date)
        while first > 0 and key in self.rows(self.dates[first - 1])[part]:
            first -= 1
        while last + 1 < len(self.dates) and key in self.rows(self.dates[last + 1])[part]:
            last += 1
        return self.dates[first:last + 1]

    def said(self, run: list[str], part: str, key: str) -> list[tuple[str, dict]]:
        """(the day it is stored in, message), in the order they were said."""
        found = {}
        for date in run:
            record = self.day(date)
            for message in stored(record, part, key) if record else []:
                found.setdefault(message["id"], (date, message))
        return sorted(found.values(), key=lambda pair: pair[1]["at"])

    def private(self, run: list[str], part: str, key: str) -> bool:
        """Whether a conversation is to be hidden with the private things: what was said while the row was private
        stays so while the conversation follows it."""
        return any(self.rows(date)[part].get(key, {}).get("private") for date in run)

    def conversations(self):
        """(run, part, id, said) of every conversation there is, each once."""
        done = set()
        for date in self.dates:
            record = self.day(date)
            for part, rows in (record["talk"] if record else {}).items():
                for key in rows:
                    run = self.run(date, part, key)
                    if (part, key, run[0]) not in done:
                        done.add((part, key, run[0]))
                        said = self.said(run, part, key)
                        if said:
                            yield run, part, key, said

    def row(self, run: list[str], part: str, key: str) -> dict:
        """The row as the latest morning of the run has it."""
        return next((self.rows(d)[part][key] for d in run if key in self.rows(d)[part]), {})


# ---- what the assistant is told ----

def title(part: str, row: dict) -> str:
    """A row's own words for itself, in one piece."""
    if part == "waiting":
        return f"{row.get('from', '')}: {row.get('asks', '')}" if row else ""
    if part == "handed":
        return f"{row.get('who', '')}: {row.get('what', '')}" if row else ""
    return row.get({"needs": "what", "alerts": "name"}.get(part, "title"), "")


def _about(part: str, row: dict) -> list[str]:
    """The row's text, quoted, and after it what the writer itself can say of its state."""
    said, state = {
        "needs": lambda: ([row["what"], row["why"], row.get("due", "")], []),
        "calendar": lambda: ([row["title"], f"{row['start']} to {row['end']}", row.get("prep", "")], []),
        "alerts": lambda: ([row["name"], row["note"]],
                           [f"Severity {row['severity']}. " + ("It is still going on."
                                                               if any(f[1] is None for f in row["fired"]) else "It has cleared.")]),
        "waiting": lambda: ([f"{row['from']} asks: {row['asks']}", row["where"], f"since {row['since']}"], []),
        "handed": lambda: ([f"{row['who']} has: {row['what']}", f"since {row['since']}",
                            f"expected {row['expected']}" if row.get("expected") else ""], []),
        "prs": lambda: ([row["title"], *(f"{one['repo']}#{one['number']} {one['link']}" for one in row.get("prs", [row])),
                         row["status"], f"Next: {row['next']}", f"Whose move: {row['who']}" if row.get("who") else "",
                         f"since {row['since']}" if row.get("since") else ""],
                        [f"It is listed under {GROUPS[row['group']]}."]
                        + ([f"It is the same work as the need {comments._shown(row['need'])}."] if row.get("need") else [])),
        "tickets": lambda: ([f"{row['id']} {row['title']}", row.get("change") or row.get("why", "")],
                            [f"Stuck for {row['days']} days."] if "days" in row else []),
    }[part]()
    return ["", f"The {KINDS[part]} it is about:", comments._words("\n".join(s for s in said if s), 1800), *state]


def message(date: str, part: str, key: str, row: dict, before: list[dict], new: dict, reply_url: str) -> str:
    """What the assistant is sent when the owner writes: enough to answer it without the page in mind, and never
    above the relay's cap. The way to answer is at the end and is never cut."""
    head = [f"{comments.OWNER} wrote in the conversation on one row of the Morning page of {date}, "
            f"part {comments._shown(part)}, id {comments._shown(key)}.", comments.QUOTE_NOTE, *_about(part, row)]
    newest = ["", f"{comments.OWNER} has just written:", comments._words(new["text"], 4000)]
    tail = ["", f"Answer on the page, not in chat: use the morning_reply tool (part {comments._shown(part)}, "
                f"id {comments._shown(key)}), with handled true if this deals with the row, or post your reply with:",
            comments.curl_command(reply_url, {"date": date, "part": part, "id": key, "text": "<your reply>"})]
    room = comments.MESSAGE_CAP - comments._size("\n".join(head + newest + tail)) - 100
    earlier: list[str] = []
    for said in reversed(before[-EARLIER:]):
        block = [f"{comments.ASSISTANT if said['by'] == 'assistant' else comments.OWNER} wrote:",
                 comments._words(said["text"], 600)]
        room -= comments._size("\n".join(block)) + 1
        if room < 0:
            break
        earlier = block + earlier
    return comments._clip("\n".join(head + (["", "Earlier in this conversation:", *earlier] if earlier else [])
                                    + newest + tail), comments.MESSAGE_CAP)
