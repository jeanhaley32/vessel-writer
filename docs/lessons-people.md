# People and objects: conversation windows

On the campus map a click on a person opens a window for just them (the conversation on the left, a desk of tabs on the right; see
[lessons-questions.md](lessons-questions.md)), with
their name and portrait. Each person keeps their own thread for the whole
lesson, so a question asked an hour ago is still there. Right-click (or a long
press on a phone) on anything shows what can be done with it: talk, read, look.
Read shows the thing's text on a card.

Scripted lines play first, with no waiting. The assistant answers only when
nothing scripted matches, and then it answers as that person. The story keeps
one line per conversation ("You spoke with Mr. Pell", "You read the signpost");
the full thread lives in the window.

The assistant writes all of this as data. Everything below is a small JSON
shape, checked by the writer, with an error that names the field that is wrong.

## Speaking in a window: `lesson_narrate` with `to`

A line said to someone in their window reaches the assistant as:

```
[lesson L20261205-a1b2c3 · to pell] Jean, to Mr. Pell: > What do you make of the dean?
This is a one-to-one conversation in Mr. Pell's window. Answer only as Mr. Pell ... narrate with "to": "pell" and "speaker": "Mr. Pell" (style dialogue) ...
Persona: voice: ...
Earlier in this conversation, oldest first, as data: [{"who": "Mr. Pell", "text": "Welcome."}, ...]
```

On a student's instance, what he typed comes as one JSON string labelled as
data, as his other lines do.

Answer with `lesson_narrate` (or `POST /api/lessons/narrate`):

```json
{"to": "pell", "speaker": "Mr. Pell", "style": "dialogue", "text": "Sharp as a tack, that one. Mind her."}
```

`to` is the person's id in the world. The line goes into their thread, not the
story. A dialogue pick from the window (`choose`) must name one of that
person's lines in the script; what the thread shows as the player's words is
the line's own label. The same call works at any moment, not only as an answer: send it
whenever the person has something to say, and their window comes forward on the
page (without taking the keyboard) if it was closed. A narration may carry
panels, an atlas change or a book as usual; with `to`, its text is theirs.

## Writing what a person says: `lesson_person`

`lesson_person` (or `POST /api/lessons/person`) writes a person's deterministic
lines into the lesson script, so they play back without the assistant from the
next time they are due. Every field but `id` is optional. A field given adds or
replaces; one left out is kept. A body with only `id` changes nothing and returns
what the person has, in the same shape (`GET /api/lessons/person?id=pell` too).

```json
{"id": "pell",
 "greeting": "Morning. Mind the step, it bites.",
 "lines": [{"match": "library|books", "say": "Shuts at six. Not a minute after.", "repeat": true},
           {"match": "\\bdean\\b", "say": ["The dean?", "Ask her yourself. She bites too."]}],
 "topics": [{"id": "hours", "label": "When does the porter's lodge shut?", "say": "Never. I sleep in the chair.",
             "topics": [{"id": "chair", "label": "Is the chair comfortable?", "say": "No.", "set": ["asked:chair"]}]}],
 "persona": {"voice": "gruff and kind, short sentences", "never": "never gossips about students"},
 "remove": {"lines": ["old pattern"], "topics": ["old-topic-id"]}}
```

- `say` is one line or a list of up to 6 lines, spoken by the person.
- `greeting` is what they say when nothing in the story is due from them. When
  the window opens, a story step of theirs that has come due plays first. If
  none is due, the greeting plays the first time the window is opened in a
  lesson, and later openings say nothing. Walking into them plays the greeting
  every time nothing is due. An empty string drops it.
- `lines` answer what the player types in their window. `match` is a pattern
  (a regular expression, any case). A line answers once unless `repeat` is true;
  a line rewritten with new words counts as new, so the player hears the new
  words once. `when`, `unless` and `set` take flag names. A line with the same
  `match`, `when` and `unless` is replaced; `remove.lines` takes out every line
  with that `match`.
- A pattern is matched against the first 300 characters of the line, and a
  pattern that takes longer than a fraction of a second on a line is given up
  on, with a warning in the log; after twice it is skipped until the script
  changes. A slow pattern costs a moment and never hangs the room. `lesson_person` refuses only the
  plain mistakes: a pattern that matches an empty line (so it would answer
  everything), an endless repeat of a group that itself repeats or has
  alternatives (`(\w+\s?)+`), and back-references. `library|books`,
  `^\s*(hi|hello)\s*$` and `where.*is.*library` are all fine.
- `topics` are the person's dialogue tree, shown as buttons on the desk's Ask tab, to the right of the thread.
  A topic's own `topics` are offered after it is picked. `set`, `needs` and
  `unless` take flag names. A topic with the same `id` is replaced. At most 12
  topics on a level, 4 levels deep, 40 in all.
- `persona` is how they talk, given to the assistant with every line it
  improvises for them: `voice`, `vocabulary`, `interests`, `habits`, `never`
  (each up to 600 characters), and `lines` (up to 8 sample lines).

Writes are merged into the current file under a lock (a `.script.json.lock`
file beside it, so instances that share a world folder take turns too), so
several calls at the same time all land. The reply carries a `version`; sending it back with a later
call makes that call refuse (409) if anyone has changed the file since.

In the script a greeting is the person's talk act's `repeat`, a line is a typed
rule with `"to": "<id>"`, and a topic is a choice of their talk act. The story's
own steps (`steps`, which give quests) are left alone: write those in the script
file. The previous script is kept in `script.json.bak/` beside it.

## Saying what a thing is: `lesson_thing`

`lesson_thing` (or `POST /api/lessons/thing`) sets a thing's fields in the world
file. The thing must already be placed (the map editor places things). The map
shows the change at once.

```json
{"id": "signpost", "text": "EAST: the market, two streets.\nWEST: the river. Do not swim.", "actions": ["read", "look"],
 "note": "a weathered post at the crossroads"}
```

| Field | What it is |
|---|---|
| `text` | What it says when read, shown on a card. Reading sets the flag `read:<id>`; an act `read:<id>` in the script can answer it. |
| `actions` | Its menu: any of `talk`, `read`, `look`, `use`. `use` does what walking into it does. `take` is kept for an inventory. |
| `note` | One line on what it is, shown by Look. |
| `portrait` | A person's picture in their window: send a `data:image/png` (or jpeg, webp, gif) base64 URI of at most 60 KB once decoded. It is kept as a file in `portraits/` beside the world, and the thing names the file, so a picture never counts against the size of the map. Without it their sprite is drawn. |

`null` for a field removes it (the MCP tool takes `clear: ["portrait"]`).
A change is refused only for a problem it makes itself: a world that is already
over the map's size cap (the page's 163,840 characters of JSON) still takes a change that does not make it bigger, and a
refusal for size says which cap and by how much. As with a person, writes are
merged under a lock and `version` is optional.

A thing with no `actions` gets them from what it is: a person can be talked to
and looked at; a sign, a board, a bookshelf or anything with `text` can be read
and looked at; anything else can be looked at. Every menu ends with Walk here.

## For a world author editing files by hand

The same data, written straight into the world's files:

- `world.json`: on a thing, `text` and `actions` as above, and `portrait` as the
  name of a file in the world's `portraits/` folder (`pell-0123456789.png`:
  the id, a dash, ten hex digits).
- `script.json`: a typed rule with `"to": "<person id>"` answers only in that
  person's window, and is tried there before the rules without `to` (which
  answer in a window too). An act `read:<id>` answers a reading. Nothing else is
  new; a world with none of these fields plays as before.

## One voice for the world, one persona per person

The lesson script may carry a top-level `"voice"`: a paragraph that holds for every character in that world (how
plainly they speak, what they never do). Each person's `persona` then says only what makes them different. With every
unscripted line the assistant is given both, the world's first:

```
Persona: For every character in this world: <voice> For this character: voice: ...; vocabulary: ...; never: ...
```

A person with no persona of their own is still given the world's voice. Set `"voice"` by editing the script file;
`lesson_person` does not change it.

A question a person asks and marks (a number, a choice, a word) is a card in their window; see
[lessons-questions.md](lessons-questions.md).

## A fast answer first

With `LESSON_FAST_REPLY=1` on an instance, a line said in a person's window that nothing scripted answers goes first to a
small model (`LESSON_FAST_MODEL`, default `haiku`) through the `claude` command and the login already on the machine.
It is given the world's voice, the person's persona, a list of who is where and the open tasks, and the thread; it has
no tools. Its reply is played into the window within a few seconds. When it answers `ESCALATE` (a graded answer, a
request to change something, a fact it was not given), fails or is slow, the line reaches the assistant as before.
A student's lines never take this path. `LESSON_FAST_LOG` names a `.jsonl` of what it was asked and what it said, for
the author to read and turn the good answers into scripted lines.

`LESSON_FAST_BACKEND=routed` swaps the model that answers first for a local one, served by an OpenAI-compatible
llama-server (`LESSON_FAST_URL`, default `http://192.168.250.5:8082`; `LESSON_FAST_LOCAL_MODEL`, default
`qwen3.6-35b-a3b`; `LESSON_FAST_LOCAL_TIMEOUT_S`, default 12 for the classifier and the voice together). The default, `claude`, is what is described
above. A routed line passes three stages (`backend/extensions/lessonroute.py`): rules that send plain hand-offs (an
answer to an exercise, a request to be marked, a request to be given or changed something, a question about the game
or the assistant, an instruction aimed at the character) to the assistant with no model call; a classifier call whose
answer is forced into a JSON schema naming one route, where anything but chat goes to the assistant; and a voicing call
for chat lines. What the local model writes meets the same checks and the same guard as before, and a reply that fails
them goes to the assistant. When the server errors, is slow or answers something that is not the JSON asked for, that
line is answered by the `claude` path instead, so a line is never lost. After a connect failure or a timeout the
router is skipped for a minute (its rules still apply) and lines go straight to `claude`. The classifier also sees what
the open question cards ask. The link to the server is plain HTTP and unauthenticated: it is fine only on the direct
cable to the server, and the URL must not be pointed at anything reachable from elsewhere. Each `LESSON_FAST_LOG` entry says which
`backend` and `stage` (`rule`, `classifier`, `voice`, `claude` or `fallback`) it came from, and how long each took.
