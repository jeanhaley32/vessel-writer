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
  Standing rule: what the player types here is the character
  acting in the world unless he marks it out of character. The answer goes in
  the world, not here.
- **The sheet** (panels) holds what the player can look up: what he carries,
  who he has met, the map, the notes. A new fact the player should keep goes
  here as well as into the story.

A fourth place belongs to the world: **a person's window**. A line the player
says to someone in their window arrives as `[lesson … · to <id>]`; answer it as
that person with `lesson_narrate`, `to` set to their id and `speaker` to their
name. Their own lines, and what objects read, are written as data with
`lesson_person` and `lesson_thing` so they play back without you. See
[lessons-people.md](lessons-people.md).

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

## Places: the atlas

The atlas (`lesson_atlas`, or `atlas` on `lesson_narrate` and `lesson_start`)
is the lesson's record of places. It holds where the player is (`here`), where
he is heading (`goal`), and every place he has found. The page draws three
things from it:

- **The map**, on the Here tab and in the expanded window.
- **The Here tab**, with the place's description, the things in it and what he
  can do there.
- **The strip above his line**, showing the place's name, its exits and its
  actions as buttons. Pressing one sends that move as his line.

Rules:

- **Move him every time he moves.** Every narration that takes him somewhere
  carries `atlas: {here: …}` in the same call. A map that lags the story is
  worse than no map.
- **Only what he has reached or seen.** Add a place when he arrives, or when he
  can plainly see it (`seen: true`, drawn dashed). Never pre-fill the world. A
  map that grows is a reward, and a full one gives the game away.
- **Keep `goal` true.** Set it when the story points him somewhere or he says
  where he is going. Clear it (`goal: ""`) when he arrives or changes his mind.
- **Exits are choices, not spoilers.** An exit may lead somewhere not yet in
  the atlas (`label: "north, into the fog"`). Keep an exit `hidden` until he
  could know about it. Use `by: "sea"` for crossings by water.
- **Actions are the interesting verbs here**, not every verb: two to four, each
  one worth doing (*Read the book*, *Knock*). Never turn the answer to the
  puzzle into a button.
- **Things** are people, items and clues in the place. Give each a `label`, a
  one-line `note` and a `kind` (`person`, `danger`, `clue`, or none for an
  item). Point `ref` at the entry on the sheet (`{panel: "people", item:
  "clerk"}`, matching a list item's `id` or label), so pressing it brings that
  entry up. At most six per place are drawn on the map.
- **Coordinates are grid cells.** Use whole numbers, with neighbours one apart
  and up negative. Leave a gap of two for water or a long road.

The `map` panel widget still exists for a map that is not the player's own,
such as a chart he finds or a building plan. It takes `{rooms, links, markers,
here, goal}` in the same shape.

## Panels

- Name tabs for the world (*Primer*, *Gear*, *People*, *Notes*). *Character* is
  reserved for the sheet that carries between lessons.
- Lists: `state: new` for what he has just gained, `locked` for what he can see
  but not use yet, `spent` for what is used up.
- Give each list item an `id` when a map marker will point at it.
- Prefer a real widget over `html`. Keep `html` for drawings and diagrams that no
  widget can do.
- Before writing `html` by hand, look in `lesson-widgets/`: sorter, ranker, estimate, shift,
  tuner, evidence and scrubber are tested interaction widgets, one command each to put in a
  lesson (`lesson-widgets/README.md`). Pick the control the puzzle needs, not a text box.

## Pace

- One beat per move. Answer what he did, show the consequence, and stop. He
  sets the pace.
- Hints come in tiers in the side chat: a nudge, then a pointer, then the
  concept. Give the answer only when he asks for it.
- When he earns something real (a skill, a key, a door), say so in the world and
  put it on the sheet in the same call.
