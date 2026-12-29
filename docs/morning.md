# The Morning page

One page a day of what needs the owner, filled in by the assistant. It is off until switched on (View, Features,
Morning; or `WRITER_FEATURES_ON=morning`), and a guest or school instance does not have it. Open it with the Morning
button beside Today, from the palette, or at `?morning` and `?morning=2026-01-15`.

The assistant reads the owner's calendar, mail, messages, tickets and alerts by whatever means it has, ranks what needs
them and sends the page with the `morning_put` tool ([writer-mcp.md](writer-mcp.md)). The writer itself reads none of
those.

## What the owner can do

- **Done** strikes a thing through. **Tomorrow** takes it off, and it is on the next morning whether or not the
  assistant lists it again. Ticks are kept on the server, so they follow the owner between devices, and are set on the
  latest morning only. Done belongs to its day: a thing listed again on a later one is open again.
- **Note** says something about one thing. It is delivered to the assistant as a comment is (`LISTEN_INJECT_URL`); the
  answer shows under it. A note that could not be delivered says so, and `morning_get` lists it as unanswered.
- **Hide private** takes everything marked private off the page, on every device: needs, alerts, people waiting and
  tickets go, a meeting keeps its time under the word "Private", and only the number hidden is said. Also `Ctrl Alt P`
  and the palette. It hides from a screen and is not access control: anyone who can use the writer can show it all
  again, and `GET /api/morning/latest?all=1` answers with all of it.

## The shape of a morning

| Key | What it is |
|---|---|
| `date`, `summary`, `generated` | the day; a sentence or two on how it stands (never hidden); when it was made |
| `sources[]` | `id`, `name`, `ok`; with `ok` true `checked`, with `ok` false `note` saying why. `calendar`, `email`, `tickets` and `alerts` must be listed |
| `needs[]` | five at most, most important first: `id`, `what`, `why`, `source`; `due`, `urgent`, `link` |
| `calendar[]` | that day's meetings: `title`, `start`, `end`; `prep`, `optional`, `link` |
| `alerts` | `from`, `to`, `items[]`: `id`, `name`, `severity` (`critical` or `warning`), `note`, `fired` as `[start, end]` pairs with `end` null while it goes on; `week`, `link` |
| `waiting[]` | `from`, `where`, `asks`, `since`; `link` |
| `tickets` | `changed[]`: `id`, `title`, `change`; `stuck[]`: `id`, `title`, `why`, `days`; both may have `link` |

Every need, meeting, alert, person waiting and ticket may carry `"private": true`. Times are ISO 8601 with their zone.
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
  "tickets": {
    "changed": [{"id": "T-12", "title": "Shorten the deploy", "change": "Merged last night.", "link": "doc:plans/deploy.md"}],
    "stuck": [{"id": "T-7", "title": "Move the secrets", "days": 9, "why": "Waiting for access."}]
  }
}
```

## Where it is kept

`<state dir>/mornings/<date>.json`, one file a day holding the morning, what was carried over, the ticks and the notes;
the last 60 are kept. Whether private things are hidden is in `<state dir>/morning.json`; if that file cannot be read,
they are hidden.

## The routes

| Route | What it does |
|---|---|
| `GET /api/morning` | the dates there are, latest first, and `hide_private` |
| `GET /api/morning/{date}` or `/latest` | one morning with its marks and notes; private things left out while hidden, unless `?all=1` |
| `PUT /api/morning/{date}` | check and store a morning |
| `POST /api/morning/mark` | `{date, id, mark: done \| tomorrow \| none}` |
| `POST /api/morning/note` | `{date, id, text}`, the owner's |
| `POST /api/morning/reply` | `{date, id, note, text}`, the assistant's answer |
| `POST /api/morning/private` | `{hide: true \| false}` |

Open pages follow along on `/api/comments/stream`, which they already hold: an event of type `morning` carries the date
that changed, or `hide_private`, and nothing of the morning itself.
