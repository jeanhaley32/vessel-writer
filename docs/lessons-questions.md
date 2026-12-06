# Question cards

A question a teacher or the story asks is data in the lesson script, and the server marks the answer. The player sees a
card: in the person's conversation window, just above the chat line, or under the story pane when the question has no
person. The answer key never reaches the page until the question is resolved. Nothing here is scored or graded: a wrong
answer costs nothing, and tries are unlimited.

## A question, as data

The script gets a top-level `questions` object, id to question. Ids are 1 to 60 letters, digits, `.`, `:`, `_` or `-`.

```json
{"questions": {
  "uptime.budget": {
    "by": "marlow", "type": "number",
    "ask": "A service promises 98% over a 600-minute window. How many minutes may it be down?",
    "answer": 12, "tolerance": 0.5, "unit": "minutes",
    "working": "The part not promised is 2%. 0.02 x 600 = 12.",
    "hints": ["Work out the part you did not promise first.",
              "On other numbers: 90% of 100 minutes leaves 10 minutes."],
    "tries": 3, "set": ["checked:uptime"],
    "similar": ["uptime.budget-b"],
    "then": [{"text": "That is the idea. Now the tools.", "speaker": "Mr. Marlow", "style": "dialogue", "ask": ["tools.list", "tools.where"]}]}}}
```

| Field | Meaning |
|---|---|
| `type` | `choice`, `choices`, `number` or `text` |
| `ask` | the question, in the same markup as a beat: `**bold**`, `` `code` ``, `$x^2$`, code blocks |
| `by` | a person's id. The card shows in that person's window and the thread keeps the exchange. Without it the card sits under the story. |
| `working` | shown once the question is resolved |
| `hints` | up to 8, revealed one at a time with no penalty |
| `tries` | default 3. The number of wrong tries after which the card offers **Explain this**. It never locks the question. |
| `set` | flags set when the question is passed, through the same path as any flag, so quests refresh and the logbook line writes |
| `then` | beats played after a pass; they may carry `ask` themselves |
| `similar` | ids of other questions that can stand in for this one after an explanation (below). An id that is this question, or is not in `questions`, is logged and ignored. |

By type:

- `choice`: `options` is 2 to 8 of `{"text", "correct", "why"}`, exactly one `correct`. `why` is shown when that wrong option is picked.
- `choices`: the same, at least one `correct`. All the correct options and no wrong one must be picked.
- `number`: `answer` and an absolute `tolerance` (default 0), and an optional `unit` shown after the box.
- `text`: `accept` is a list of accepted answers, compared after trimming, collapsing spaces and lowercasing.

A number the player types may carry words and units. The first number in it is read: `43.2 minutes`, `about 7.2 min`.
A comma is a decimal mark only when it cannot be a thousands mark: `7,2` is 7.2, `1,440` is 1440, `1,2,3` is refused. An
answer with no number is refused (400) and does not count as a try.

A question is checked when the script loads. One that is wrong is logged and never opened; the rest of the lesson
carries on.

## Opening a question

A beat in an act step, a `repeat`, a typed rule or a topic answer carries `"ask": "uptime.budget"` for one question, or
`"ask": ["tools.list", "tools.where"]` for a set, asked in order. The question opens after the beat is said. (A beat's
`"ask": "pell"` naming a person who can be asked anything still works: a string that is not a declared question is a person.)
A beat with only `ask` and no text says nothing and just opens the question.

Each place holds one card: one per person and one for the story. Opening another question for a place replaces a
finished card there and waits behind an unfinished one. A question already passed, or already open, is not opened again.
State is kept per session with the script's own state, so it survives a restart.

## What the page gets

`GET /api/lessons/state` carries `questions`, the open cards. A `questions` event on the stream carries them again
whenever they change. A card:

```json
{"id": "uptime.budget", "by": "marlow", "type": "number", "ask": "...", "options": [], "unit": "minutes",
 "tries_used": 1, "can_explain": false, "can_similar": false,
 "hints": ["Work out the part you did not promise first."], "hints_more": true,
 "position": 1, "of": 2, "result": null}
```

`options` are texts only, shuffled in an order that is the same for a session and question every time. `tries_used` counts
wrong tries. `result` is null until the question is resolved, then
`{"correct", "explained", "working", "answer", "why"}`, where `answer` is the right answer (a list of texts for choices).

## Endpoints

All are the player's own moves from his browser, as `/api/lessons/talk` is: a student may use them, the assistant's
bearer may not.

- `POST /api/lessons/answer {"id", "answer"}` where `answer` is a text, a number, or a list of option texts. Reply:
  `{"correct", "tries_used", "can_explain", "why", "result", "next"}`. `result` is set only for a right answer; `next` is the
  id of the next card of the set. A right answer is recorded, sets the question's flags, plays `then`, and opens the next
  question of the set. A wrong one is counted and nothing else.
- `POST /api/lessons/answer {"id", "close": true}` puts a finished card away, so the card waiting behind it shows.
- `POST /api/lessons/hint {"id"}` reveals the next hint and returns the card.
- `POST /api/lessons/explain {"id"}`, once `can_explain`: resolves the question as explained, not passed. The card shows
  the working and the right answer, no flags are set, and a person's thread keeps the working as one line from them.
  Returns the card.
- `POST /api/lessons/similar {"id"}`, after an explanation, when `can_similar`: the next question of `similar` that has not
  been passed or explained, opened in the same place and the same position of the set. Passing it sets its own flags and
  those of the question it stood in for, and plays that question's `then` too. Returns the new card.
- `POST /api/lessons/skip {"id"}`, after an explanation: closes the card and opens the next question of the set. No flags
  are set. Returns `{"ok", "next"}`.

Refusals: 404 when the question is not open, 409 when it cannot take that move now (finished, no hint left, not yet
explainable), 400 for an answer not in a form the question takes.

## The record

Every attempt is an `answer` event: `{"question", "answer", "correct", "tries_used", "hints_used", "seconds"}`, with
`"explained": true` for an explanation (and `answer` null). `tries_used` is the count of wrong tries so far. For a question
with `by`, the thread also gets "You answered: ..." from the player and "Correct." or "Not yet." (plus the option's `why`)
from the person. An explained question puts the `working` into the thread (nothing is added when it has none).

## The card

"Ms. Okoro asks", "2 of 4" in a set, the question, the control for the type (radio list, checkbox list, a number box with
its unit, a text box), Submit, Hint while hints remain, and **Explain this** once `tries` wrong tries are in. After a wrong
try: "Not yet." and the option's `why`. When resolved: "Correct." with Next (a card follows) or Close; or "Here is how it
works." with the working and the right answer, and **Try a similar one** (when there is one) and **Move on**. Enter submits
from the number and text boxes. A person with an unanswered card shows a "Question" marker on their window title, and a `?`
on their name in the list of people.

### Structure, for styling

The question and the answer are separate regions, each its own element, and none is rendered inside another, so each can be
formatted without disturbing the others:

```
section.q-card
  header.q-head        h3 (who asks), span.q-pos ("2 of 4")
  div.q-ask            the question text only: the lesson's markdown, maths, code blocks
  div.q-answer         div.q-note (after a wrong try), form.q-form: .q-options / .q-field (+ .q-unit), .q-actions (.q-go)
  div.q-hints          the hints revealed so far
  div.q-result         .q-verdict, .q-working (same renderer as q-ask), .q-key, .q-actions; ok or explained
```

`q-answer` is shown while the question is open and `q-result` once it is resolved, so a card never holds both. `q-ask` scrolls
on its own (both ways) and is the region that gives way when the card is taller than its room, a person's window or the
space under the story; the others keep their layout. Colours come from the page's custom properties (`--panel`, `--side`,
`--hair`, `--accent`, `--ok`, `--bad`), so every theme applies. The hosts are `#talk-desk` (in a person's window, above the
chat line) and `#story-question` (above the story's input), both `.q-host`.

## The fast model

While a question is open and unresolved, its answers (the number as written, each accepted text, each correct option) are
added to the script's `guard` for the fast reply, so a teacher cannot give one away in conversation. A short answer such
as `2` stops any fast reply that contains that digit; the line then goes to the assistant as before.
