# The Morning page

One page a day of what needs the owner, filled in by the assistant. It is off until switched on (View, Features,
Morning; or `WRITER_FEATURES_ON=morning`), and a guest or school instance does not have it. Open it with the Morning
button beside Today, from the palette, or at `?morning` and `?morning=2026-01-15`.

The assistant reads the owner's calendar, mail, messages, tickets, alerts and pull requests by whatever means it has,
ranks what needs them and sends the page with the `morning_put` tool ([writer-mcp.md](writer-mcp.md)). The writer itself
reads none of those, and never talks to where the code is hosted.

## What the owner can do

- **One of today's three** marks a need as having to be done before the day ends: it moves to "Today's three", above the
  list, with its number and its conversation. With three there already it asks which goes back. **Done** crosses it off
  there; **Back to the list** is for one not done. When all are done, **Choose the next three**, or marking another,
  begins anew with the done ones in the list. They belong to the day: the next morning starts with none, and has
  those not done in its list, listed again or not, with the words "One of yesterday's three". The assistant may set the
  next step of one (`morning_three`) and suggest up to three, each with a reason (`morning_suggest`), which are shown
  while there is a free place. Only the owner marks.
- **Work on this** tells the assistant so in the chat, and opens the document when the row links to one. It marks nothing,
  but one of today's three is then the one in hand: drawn larger, the others dimmed, until another is begun, or it is
  done, sent back or **Put down**.
- **Add link** puts a link of the owner's own at the top of the page, where it stays from day to day; **Edit** changes or
  removes them. The assistant can too (`morning_link`). One goes to what a row may link to, or to a path on the writer's
  own address, `/some-app/start`; all but documents open in a new tab.
- Every item has a number, in every part, the same one the assistant is given, so either can say "number 47". It is the
  item's for good: from day to day, and after it is done, handled or no longer listed. No other item is ever given it. An
  item is its part and id, so one listed again after a month has the number it had. A pull request that is the same work
  as a need has the need's number.
- **Done** strikes a thing through. **Tomorrow** moves it to the end of the list, greyed, until
  **Bring back** returns it to its place; and it is on the next morning whether or not the assistant lists it again. Ticks are kept on the server, so they follow the owner between devices, and are set on the
  latest morning only. Done belongs to its day: a thing listed again on a later one is open again.
- What is done or put off is left out of the list. Above it are **Done** and **Tomorrow** with how many there are of each: pressed,
  they are listed too. The browser remembers which. One whose conversation is open, or that the assistant points at, stays in sight.
- **Open PRs**, under the needs, is the owner's open pull requests in four groups: **Comments to address**, **Ready to
  merge**, **Waiting on review** and **Drafts**, each with the oldest first and those of no known age last. A row says
  what the change is, how it stands, the next step and whose move it is, and each repository and number is a link. The
  drafts are one line with their number until pressed, which the browser remembers. A row that is the same work as a
  need has that need's **One of today's three**, which marks the need, and says when the need is one of the three, done
  or put off. A row stays when its need is done, marked **Done**: the pull request may still be open.
- **Talk** opens the conversation on one row, under the row: a need, a pull request, an alert, a meeting (under the
  timeline, with its name), a person waiting or a ticket. Outside the needs the control shows when the row is pointed at or has the focus,
  and always on a touch screen. Enter sends, Shift Enter makes a line, Escape folds it; what is written and not sent is
  kept. See [Conversations](#conversations).
- **Hide private** takes everything marked private off the page, on every device: needs, pull requests, alerts, people
  waiting and tickets go, a meeting keeps its time under the word "Private", and only the number hidden is said. A pull
  request that is not private and belongs to a private need stays, without anything of the need. Also `Ctrl Alt P`
  and the palette. It hides from a screen and is not access control: anyone who can use the writer can show it all
  again, and `GET /api/morning/latest?all=1` answers with all of it.

The assistant can open the page at a day and a row (`POST /api/show` with `{"morning": true, "date", "row"}`; writer-mcp's
`doc_show`), under the same rules as a document: only from the chat or an empty Talk box, never over something half
written, and not with Follow switched off. The row is marked for a moment, and Back returns to the document. An id that is
in several parts means the need. A private row is not shown while private things are hidden.

## Conversations

A message of the owner's is delivered to the assistant as a comment is (`LISTEN_INJECT_URL`), with the row's part, id
and own words and the last few messages, so that it can answer without the page in mind. One that could not be delivered
says so, and `morning_get` lists the conversation as unanswered until the assistant writes in it.

The assistant can write on any row, first or in answer, and more than once (`morning_reply`). What it writes marks the
row and the Morning button until the owner has had the conversation unfolded on a page that is on show; while the
morning is not on show it is also said at the foot of the page. With `handled: true` the row
leaves the page, whatever its part, and another put of the day does not bring it back; one of today's three stays there as
done. It is kept with its number and its conversation, and a message of the owner's, or taking `handled` off, puts it back
in its place. Like Done it belongs to its day: listed on a later one, it is open again.

A row is addressed by its part (`needs`, `calendar`, `alerts`, `waiting`, `tickets`, `handed`, `prs`) and an id:

- needs, pull requests, alerts and tickets have one. No two rows of a part may share it, and a ticket is listed once,
  under changed or under stuck.
- meetings, people waiting and things handed to others may be given one, which is best: the calendar's or the mailbox's
  own. Without it one is made from the meeting's title and the clock time it starts, from who is waiting, where and since
  when, or from who has what. A meeting
  that is renamed or moved is then a new row. Two identical rows get different ids.

A conversation follows its row: the next morning that lists the same part and id shows it. A row that is not listed
again keeps it on the days it was on, where it can still be read and gone on with, and `unanswered` still finds it. If
the assistant writes about such a row, the latest page points to the day. What is written after a day has passed, or
names an older date, goes to the latest morning that has the conversation. A second put of a day never takes a
conversation off it: a row left out is kept, marked "No longer listed".

## The shape of a morning

| Key | What it is |
|---|---|
| `date`, `summary`, `generated` | the day; a sentence or two on how it stands (never hidden); when it was made |
| `sources[]` | `id`, `name`, `ok`; with `ok` true `checked`, with `ok` false `note` saying why. `calendar`, `email`, `tickets` and `alerts` must be listed |
| `needs[]` | most important first, as many as there are (100 at most): `id`, `what`, `why`, `source`; `due`, `urgent`, `link` |
| `calendar[]` | that day's meetings: `title`, `start`, `end`; `id`, `prep`, `optional`, `link` |
| `alerts` | `from`, `to`, `items[]`: `id`, `name`, `severity` (`critical` or `warning`), `note`, `fired` as `[start, end]` pairs with `end` null while it goes on; `week`, `link` |
| `waiting[]` | `from`, `where`, `asks`, `since`; `id`, `link` |
| `handed[]` | "Waiting on others", what the owner waits for: `who`, `what`, `since`; `id`, `expected` (in words), `link`. May be left out, and shows only when there is something |
| `tickets` | `changed[]`: `id`, `title`, `change`; `stuck[]`: `id`, `title`, `why`, `days`; both may have `link` |
| `prs[]` | "Open PRs", 60 at most: `id`, `title`, `group` (`comments`, `ready`, `review` or `draft`), `status` and `next` (in words); `who` (whose move it is), `since`, `need`. The pull request is `repo`, `number` and `link`, or, for a row that stands for several, `prs[]` of those three (1 to 12) in their place. May be left out, and shows only when there is something |

A pull request's `need` is the `id` of a need of that morning, listed or carried onto it, that is the same piece of work.
Its links are `http` or `https` only.

Every need, meeting, alert, person waiting, thing handed to others, pull request and ticket may carry `"private": true`. Times are ISO 8601 with their zone.
A link is `http`, `https`, `slack`, `mailto`, or `doc:folder/name.md` for a document of this writer. A `need`'s `id`
stays the same from day to day, which is how one put off is not listed twice.

A morning that does not fit is refused with a 422 listing every problem in words, and nothing is changed. The whole is
at most 256 KB, and each text has a limit of its own.

## An example

Everything here is invented.

```json
{
  "date": "2026-01-15",
  "generated": "2026-01-15T08:00:00+00:00",
  "summary": "One alert is still going. The afternoon is clear.",
  "sources": [
    {"id": "calendar", "name": "Calendar", "ok": true, "checked": "2026-01-15T07:55:00+00:00"},
    {"id": "email", "name": "Email", "ok": true, "checked": "2026-01-15T07:55:00+00:00"},
    {"id": "chat", "name": "Chat", "ok": false, "note": "the sign-in expired"},
    {"id": "tickets", "name": "Tickets", "ok": true, "checked": "2026-01-15T07:56:00+00:00"},
    {"id": "alerts", "name": "Alerts", "ok": true, "checked": "2026-01-15T07:56:00+00:00"}
  ],
  "needs": [
    {"id": "disk", "what": "Free up disk on the build machine", "why": "At this rate it fills by early afternoon.",
     "source": "alerts", "due": "Before 1pm", "urgent": true, "link": "https://example.com/alerts/1"}
  ],
  "calendar": [
    {"title": "Stand-up", "start": "2026-01-15T09:30:00+00:00", "end": "2026-01-15T09:45:00+00:00",
     "prep": "Say the disk is yours."},
    {"title": "Dentist", "start": "2026-01-15T15:00:00+00:00", "end": "2026-01-15T16:00:00+00:00", "private": true}
  ],
  "alerts": {
    "from": "2026-01-14T08:00:00+00:00",
    "to": "2026-01-15T08:00:00+00:00",
    "items": [
      {"id": "disk", "name": "Disk above 85%", "severity": "critical", "note": "Rising about 1% an hour.",
       "fired": [["2026-01-15T03:05:00+00:00", null]], "week": 1}
    ]
  },
  "waiting": [
    {"from": "Ada Example", "where": "email", "asks": "Is the 14th still right?", "since": "2026-01-14T15:20:00+00:00"}
  ],
  "handed": [
    {"who": "Bo Sample", "what": "The signed form.", "since": "2026-01-13T10:00:00+00:00", "expected": "Friday"}
  ],
  "prs": [
    {"id": "disk-cleanup", "title": "Clear old build output every night", "group": "comments",
     "status": "2 comments since yesterday", "next": "Say how long output is kept", "who": "You",
     "since": "2026-01-14T11:00:00+00:00", "need": "disk",
     "repo": "example/builder", "number": 41, "link": "https://example.com/example/builder/pull/41"},
    {"id": "rename", "title": "Rename the queue", "group": "draft", "status": "Unfinished", "next": "Change both sides",
     "prs": [{"repo": "example/sender", "number": 7, "link": "https://example.com/example/sender/pull/7"},
             {"repo": "example/reader", "number": 12, "link": "https://example.com/example/reader/pull/12"}]}
  ],
  "tickets": {
    "changed": [{"id": "T-12", "title": "Shorten the deploy", "change": "Merged last night.", "link": "doc:plans/deploy.md"}],
    "stuck": [{"id": "T-7", "title": "Move the secrets", "days": 9, "why": "Waiting for access."}]
  }
}
```

## Where it is kept

`<state dir>/mornings/<date>.json`, one file a day holding the morning, what was carried over and kept, the ticks and
what was said that day; the last 60 are kept. A message is stored once, on the day it was said, and is never moved by a
put; when the oldest day goes, what a conversation that goes on said there is handed to the next. A day stored with
notes, as before there were conversations, is read with each note and answer as a message. A file that cannot be read
is put aside as `<date>.damaged-<time>` if the day is put again. Whether private things are hidden is in `<state dir>/morning.json`; if that file cannot be read,
they are hidden.

The numbers given out are in `<state dir>/morning-numbers.json`. If it cannot be read no item shows one and none is given
out, rather than one twice; it is not written over. An item that a put of the same day drops, or whose last day is no
longer kept, goes to `<state dir>/morning-items/<number>.json` with its row and what was said on it. The page does not
show those; `GET /api/morning/item/{number}` finds them.

The links are in `<state dir>/morning-links.json`, apart from the days. When it cannot be read the page says so, and nothing is written over it.

## The routes

| Route | What it does |
|---|---|
| `GET /api/morning` | the dates there are, latest first, and `hide_private` |
| `GET /api/morning/{date}` or `/latest` | one morning, every row with its id and its number (`no`), less what is handled, with `marks`, `numbers` (of the needs, by id), `talk[part][id]`, `elsewhere` and `unanswered`; private things left out while hidden, unless `?all=1` |
| `PUT /api/morning/{date}` | check and store a morning, which may be one that was read with GET (those of today's three keep their place in `needs`); answers with `carried`, `numbers` and `unanswered` |
| `GET /api/morning/item/{number}` | one item, on the page or off it: `part`, `id`, `what`, `row` as it last was, `days`, `last`, `handled`, `mark`, `messages`, and `where`: `page`, `off` (handled or no longer listed) or `archive` (on no stored day any more) |
| `POST /api/morning/mark` | `{date, id, mark: done \| tomorrow \| none}` |
| `POST /api/morning/three` | the owner's `{id}`, with `replace: 1 to 3` when there are three, `{id, back: true}`, `{id, focus: true \| false}` and, when all are done, `{clear: true}`; `{id, next}` and `{id, done: true}` from either |
| `POST /api/morning/suggest` | `{ids: [{id, why}]}`, the assistant's, in place of the last; `{not_now: id}`, the owner's |
| `POST /api/morning/link` | `{name, link}` adds one, `{id, name, link}` changes it, `{id, remove: true}` takes it off |
| `POST /api/morning/note` | `{date, part, id, text}`, the owner's message |
| `POST /api/morning/reply` | `{part, id, text, handled, date, note}`, the assistant's; only `id` and `text` are required |
| `POST /api/morning/handled` | `{number, handled: false}` or `{date, part, id, handled: false}`: takes it off, and the row is back |
| `POST /api/morning/seen` | `{date, part, id, messages: [ids]}` |
| `POST /api/morning/private` | `{hide: true \| false}` |

A day also has `three`, the needs marked for it with `next` (those are not under `needs` or `carried`), `focus` (the id of the one in hand, or null), `suggested` (`id`,
`what`, `why`), `unfinished` (`date` and `ids`: those of the morning before that were not done, or null), `links` (`id`, `name`,
`link`) and `damaged`, what could not be read.

Where `part` is left out it means `needs`.

Open pages follow along on `/api/comments/stream`, which they already hold: an event of type `morning` carries the date
that changed, or `hide_private`, and nothing of the morning itself. One of type `show_morning` has the date and the id of the row pointed at.
