# Lessons style guide

This guide covers how the assistant presents a lesson in the MUD room: what each
tool is for, the markup the story accepts, and the habits that keep a page
readable after two hours of play. The page enforces the mechanics. The habits
are the assistant's to keep.

## The three voices

The page has three places that speak. Each has one job, and nothing crosses
between them.

- **The world** (`lesson_narrate`) is in character. It describes what the player
  sees and how the world answers his move. It never names a real command or
  tool unless the world itself would, such as a sign, a book or a terminal on a
  desk.
- **The side chat** (`lesson_say`) is out of character. It is the place for
  hints, the real concept behind a scene, check-ins and anything about the app
  itself. Plain sentences only, no effects.
- **The sheet** (panels) holds what the player can look up: what he carries,
  who he has met, the map, the notes. A new fact the player should keep goes
  here as well as into the story.

## Looks

`lesson_look` (or `look` on `lesson_start`) dresses the whole lesson. Choose the
look that suits the world, once, at the start:

| Look | Use it for | What it does |
|---|---|---|
| `plain` | Anything with no strong setting | The writer's own type and colours |
| `book` | Tales, primers, fables, histories | Serif pages, indented paragraphs, a drop cap on each scene, ornamented chapter heads, italic input |
| `terminal` | Heists, ops rooms, sci-fi | Monospace throughout, glowing chapter heads |

The player chooses his own typeface and size from **Aa** in the bar. That choice
overrides the look's typeface and is his alone. Never fight it with `{ink:…}`
across whole paragraphs.

## Story markup

The story is escaped text with a small markup. Raw HTML never renders.

Inline:

| Write | Gets | Use for |
|---|---|---|
| `**word**` | bold | The one thing in a passage he must not miss: a name, a number, a clue |
| `*words*` | italic | Thought, a book's own text, emphasis in speech |
| `~~words~~` | struck | Something crossed out or corrected in-world |
| `` `cmd` `` | code | A real command, path or value, only where the world shows one |
| `{effect:words}` | an effect | See below |

Paragraphs:

| Start a paragraph with | Gets | Use for |
|---|---|---|
| `## ` | a chapter heading | The start of a new chapter or a new place, at most once per scene |
| `> ` | a set-off passage | A sign, a letter, a page of the Primer, an inscription |
| `---` alone | a scene break | Time passing or a cut to elsewhere |

### Effects

| Effect | Looks like | Reach for it when |
|---|---|---|
| `jitter` | Letters that tremble | Fear, cold, a failing machine, a voice breaking |
| `wave` | Letters that rise and fall | Magic, the sea, singing, drunkenness |
| `glow` | A soft pulsing light | Something lit, holy or powered on |
| `flicker` | A light that cuts out now and then | A failing lamp, a dying signal, a ghost |
| `fade` | Fades in from a blur | Something appearing: ink rising, a figure in fog |
| `whisper` | Small, soft and italic | A whisper, an aside, a voice far off |
| `shout` | Heavy capitals | A shout, an alarm, a sign in red |
| `ink` | Handwriting | A note, a signature, the Primer writing on its own |
| `caps` | Small capitals | Names of places, ships, institutions, as a book would set them |
| `redact` | A black bar until hovered or focused | A secret on a document, a censored name, a clue to earn |

Rules for effects:

- Use at most one or two per passage. If every line moves, nothing does.
- Italic and bold need a space, a quote or a dash on each side, so `eighty-*five*` works and `*.txt` stays as written.
- Keep effects short: a word or a phrase. Past about 80 characters the page
  keeps the look but drops the per-letter motion.
- An effect carries meaning. Use the same one for the same kind of thing all
  lesson long, so the player learns that `glow` means *powered*.
- Only the newest 24 entries animate, and the motion stops entirely for anyone
  with reduced motion set. Nothing important may depend on the motion itself.
- Effects belong in the world. The side chat stays plain.

Example:

```
## The Jetty

The lighthouse stands on its rock, {flicker:dark}. A sign is nailed to the bollard:

> Ferries on these isles sail to **names**, not places.

The Primer writes beneath the picture: {ink:It was the telling that was wrong.}
```

## The map

The `map` widget is a grid of rooms that fills in as the player explores.

- **Only what he has reached or seen.** Add a room when he arrives, or when he
  can plainly see it from where he is (then `seen: true`, which draws dashed).
  Never pre-fill the world. A map that grows is a reward; a full map gives the
  game away.
- **Coordinates are grid cells.** Use whole numbers, with neighbouring rooms one
  apart. Leave a gap of two for water or a long road. `links` draw the
  corridors between rooms; add a third element `"sea"` (`["jetty", "post99", "sea"]`) for a crossing by water, drawn dashed.
- **`here`** is the room he is in. The small map in the panel shows only the area
  around it. The expanded window (Expand, or a click on the map) shows
  everything and can be panned and zoomed.
- **`goal`** is where he is heading now: the place the story has pointed him at, or where he said he is going. It gets a pulsing ring and a line under the small map, and the small map always keeps it in frame. Move `here` with him on every trip, and change `goal` as soon as his aim changes.
- **Markers** are things in a room: an item, a person, a clue. Give each a
  `label`, a one-line `note`, and a `kind` (`person`, `danger`, `clue`, or none
  for an item). Use a `glyph` of one character only when it helps. Point `ref`
  at the panel holding its entry (`{panel: "inv", item: "Spyglass"}`, matching
  the item's `id` or `label`), so a click brings that entry up on the sheet.
- At most six markers per room are drawn. A room that needs more should be
  split.

Send the whole map each time it changes (`op: patch`, `data`). It is small, and
the page redraws it in place.

## Panels

- Name tabs for the world (*Primer*, *Gear*, *People*, *Notes*). *Character* is
  reserved for the sheet that carries between lessons.
- Lists: `state: new` for what he has just gained, `locked` for what he can see
  but not use yet, `spent` for what is used up.
- Give each list item an `id` when a map marker will point at it.
- Prefer a real widget over `html`. Keep `html` for drawings and diagrams that no
  widget can do.

## Pace

- One beat per move. Answer what he did, show the consequence, and stop. He
  sets the pace.
- Hints come in tiers in the side chat: a nudge, then a pointer, then the
  concept. Give the answer only when he asks for it.
- When he earns something real (a skill, a key, a door), say so in the world and
  put it on the sheet in the same call.
