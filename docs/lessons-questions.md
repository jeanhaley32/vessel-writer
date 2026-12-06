# Question cards

A question a teacher or the story asks is data in the lesson script, and the server marks the answer. The player sees a
card: on the desk of the person's conversation window (the Question tab, beside the conversation), or under the story pane when the question has no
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
- `choices`: the same, at least one `correct`. All the correct options and no wrong one must be picked. A wrong try says only
  "Not yet.": no option's `why` is shown then (it would turn all-or-nothing into feedback option by option). The `why` lines of
  the wrong options appear in the result once the question is resolved.
- `number`: `answer` and an absolute `tolerance` (default 0), and an optional `unit` shown after the box.
- `text`: `accept` is a list of accepted answers. An answer and the accepted ones are compared after Unicode NFKC, casefolding,
  curly quotes made straight, surrounding backticks and quotes and one trailing full stop taken off, and inner spaces collapsed:
  `` `PWD`. `` and `"pwd"` both match `pwd`.

A number the player types is read as one number, with words and units around it ignored: `43.2 minutes`, `about 7.2 min`, `~7.2`,
`97.5%`. It may begin with its decimal mark and keeps its sign: `.5` is 0.5, `-.5` and `−0.5` are -0.5. A hyphen, a minus sign
(U+2212) or an en dash (U+2013) is a minus when it comes right before the number at the start, after a space or after an opening
bracket (a hyphen or minus sign also after a sign such as `=` or `~`); one stuck to a word, as in `T-7`, is not read as a sign
and the answer is refused. A space or thin
space is a thousands mark (`1 440` is 1440). A comma is a decimal mark only when it cannot be a thousands mark: `7,2` is 7.2,
`1,440` is 1440, `1,2,3` is refused. Nothing is guessed: an answer with no number, with separators that do not add up, with a
number too big to be one (400 digits, infinity), or with more than one number (`3/4`, `1e3`, `43 min 12 s`, `1404/1440 = 97.5%`)
is refused with 400 and does not count as a try. The message for more than one number is "Give just the number." The same
message and no try for a digit stuck to a vulgar fraction or a superscript or subscript digit (`1½`, `10²`), and for a dash
stuck to a word before the number (`T-7`).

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

Of a set, only the first question is checked against the quests' order when the set opens (a question whose `set` flags would
come before their turn in a sequential quest is not opened); each later one is checked when its turn comes, with the flags as
they are then, and is skipped with a log line if it is still out of order. So a set of consecutive quest steps is asked whole.
A question that is removed from the script or becomes invalid while it is open does not hold its place: its entry is finished
and the place goes on to what waits behind it. That is done only for a script that loaded: while the file cannot be read and
there is no earlier good copy, nothing is closed, and the cards come back when the script does.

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

All are the player's own moves from his browser, as `/api/lessons/talk` is: a student may use them (they are on the school
gate's list), the assistant's bearer may not.

- `POST /api/lessons/answer {"id", "answer"}` where `answer` is a text, a number, or a list of option texts. One answer per half
  second per session (like `/talk`): a second one in a rush gets 429 "one at a time, please", is not marked and counts no try.
  The window starts once an answer has been marked; a refused one (400, 404, 409) does not use it up.
  Reply:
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
- `POST /api/lessons/skip {"id"}`, after an explanation: closes the card and opens the next question of the set. The questions
  that the `then` beats of the question (and of the one a similar question stood in for) ask are kept for the end of the set,
  and open then, in order and without repeats, the ones already passed left out: whether the set ends by passing its last
  question, moving on from it or closing it. So a lesson chained through `then` beats (q1's then-beat asks q2, and so on) goes on,
  also when q1 was moved on from in the middle of a set; the beat that asks q1 can not fire again. No flags are set and no
  text is played. Returns `{"ok", "next"}`, `next` being the next question of the set or, at its end, the first question opened.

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
try: "Not yet." and, for a `choice`, the option's `why`. When resolved: "Correct." with Next (a card follows) or Close; or
"Here is how it works." with the working and the right answer, and **Try a similar one** (when there is one) and **Move on**.
Enter submits from the number and text boxes. There is one primary button in each state (Submit, Next or Close, or Try a
similar one, which is Move on when there is none). A person with an unanswered card has a dot on the Question tab, and a `?`
on their name in the list of people; the window's title also says "Question", but only while the tab is out of sight (the
desk is folded, or another tab or view is showing).

What the page does with an answer: the buttons wait while a request runs. After a right answer the open cards are fetched
again before Next or Close is drawn, so it is the right one. A 404 on any move (the card was closed from somewhere else, or the
lesson moved on) fetches the cards again and shows no error. A 429 shows "One at a time, please." and keeps what was typed. A
refusal for any other reason shows under the card. Focus goes only to the card that changed, so a card elsewhere never pulls
the keys.

The text of a question, a hint, the working, an option and a note is the lesson's markup, escaped first: `<script>`, tags and
quotes show as text and run nothing. The markup includes pipe tables (a header row, a separator row such as
`|:--|:-:|--:|` for left, centre and right, then rows; cells are inline text, `\|` is a pipe in a cell). A wide table scrolls
sideways inside its container. A table of more than 20 columns or 200 rows is shown as ordinary paragraphs instead. The renderer
puts the class `md-table` on every table it makes, and the table styling hangs on that class, so a table in the story, a
conversation or a panel looks like one in a card. Without browser storage the card works the same; only the folded desk is not remembered.

### Structure, for styling

The question and the answer are separate regions, each its own element, and none is rendered inside another, so each can be
formatted without disturbing the others:

```
section.q-card
  header.q-head        h3 (who asks), span.q-pos ("2 of 4")
  div.q-ask            the question text only: the lesson's markdown, maths, code blocks, tables
  div.q-answer         form.q-form: .q-options / .q-field (+ .q-unit), .q-actions (.q-go); then .q-note (status), after a wrong try
  div.q-hints          h4.q-label "Hints", the hints revealed so far as a numbered list (while the question is open)
  div.q-result         h4.q-label "Result", .q-verdict, .q-working (same renderer as q-ask), .q-key; a status region; ok or explained
  div.q-actions.q-next the buttons that follow the result
```

`q-answer` is shown while the question is open and `q-result` once it is resolved, so a card never holds both; once resolved
the working takes the hints' place. `q-ask` scrolls on its own (both ways) and is the region that gives way when the card is
taller than its room, a person's window or the space under the story; when the options are still too many for what is left,
they scroll with a shadow at the edge that has more behind it, and the buttons stay in view. The card has no frame of its own:
the desk or the strip under the story is the frame, and the regions are told apart by a hairline, with a label where it helps.
What appears later (a note, a hint, the result) comes below what is already there and eases in (opacity and a short slide), so
nothing already on screen moves, and not at all under `prefers-reduced-motion`. Spacing, type and radius are the page's tokens
(`--s-1`..`--s-6`, `--fs-1`..`--fs-6`, `--r`), and the colours are its custom properties (`--panel`, `--side`, `--hair`,
`--line`, `--accent`, `--ok` for Correct, `--warn` for Not yet, `--bad` for a refusal), so every theme applies. The hosts are
`#talk-desk` (the desk's Question tab) and `#story-question` (above the story's input), both `.q-host`. The card is drawn by
`mountQuestion(host, card, place)` into whatever container it is given and assumes nothing about the window around it. A redraw of
the same card keeps the `.q-result` and `.q-note` status regions that are already there when their text is unchanged (they are
live regions, and a screen reader reads a region that is made again), and only what is new is made.

## The conversation window and its desk

A person's window has two panes. On the left is the conversation (`#talk-log` and the text input), which always has the full
height. On the right is the desk, a small tab strip over a panel. Each pane scrolls on its own, and what one holds never changes
the size or scroll position of the other.

- Tab **Ask** holds the things the player can ask this person (their topics, as buttons; picking one sends the same request as
  before). Tab **Question** holds the question card. A tab exists only when it has something: with no open question the
  Question tab is hidden, with no topics the Ask tab is, and with neither the desk is hidden and the conversation takes the
  full width.
- A question newly open for the person showing switches the desk to Question. The Question tab carries a dot while a question is
  open and unanswered. The conversation's text input keeps focus: nothing here moves it, and on a narrow window a player who is
  in the middle of a line sees the dot instead of being switched (on a phone or a viewport narrower than a window's single-pane
  width, this holds while any text field has the keys, or a line is half written in the story, side chat or conversation box).
- A question newly open for a person whose window is closed, or is showing someone else, opens that person's window on the
  Question tab and raises it, without taking the keys from wherever the player is typing. If the desk is folded the marker shows
  on the rail and in the title; on a narrow window the Question view is selected. Three cases it leaves alone: a line half typed in
  the conversation's input (it would go to the wrong person; the asking person's chip in the list of people shows a `?` instead),
  a phone or narrow viewport where the player is typing in any text field (the window would cover the story: only the marker
  shows), and a question that was already open when the page loaded.
- The fold control at the end of the tab strip collapses the desk to a narrow rail that shows only the tabs' markers (a click on a
  tab there unfolds it onto that tab). The choice is kept in the browser (`lessons_desk_folded`) when storage is available.
- The window is about 44rem wide by default, split near 55/45, each pane with a minimum, and it is still dragged and resized
  as before. A size remembered from the one-pane window is widened once.
- Below about 34rem of window width (and in the phone layout, where the window fills the screen) two panes do not fit, so
  the panes become views behind a segmented switch, **Talk | Ask | Question** (only the ones that exist, with the dot on
  Question). An open question switches to Question, a line sent switches to Talk, and so does picking a topic. Its targets are
  44px tall.
- The tab strip is a `tablist` of `tab`s over `tabpanel`s; the arrow keys, Home and End move between tabs. The conversation
  stays `role="log"`. In the Talk | Ask | Question switch the conversation is the Talk tab's `tabpanel`; a panel is labelled by the
  tab that is on screen in the current layout (the desk's strip in two panes, the switch in one); a folded desk selects no tab
  while its panel is hidden.
- The tabs are data (`deskTabs` in lessons.js: id, label, panel, `exists()`, `marker()`), so a later tab, a quiz or a test, is one
  more entry. The page-level test is `tests/lessons_desk.test.mjs`.

## The fast model

While a question is open and unresolved, its answers (the number as written, each accepted text, each correct option) are
added to the script's `guard` for the fast reply, so a teacher cannot give one away in conversation. The guard covers the
current question of each place and the later questions of a set in progress. A term of one or two characters is matched only as a
whole token (an answer of `2` stops "2 minutes" and "it is 2." but not "12" or "2.5"); a longer one stays a substring match,
case-insensitive. When the fast reply is not shown, the line goes to the assistant as before, and when it comes from the window
of a person who has an open unresolved question, the assistant's note says "A question is open on their desk; do not state its
answer: explain the method on other numbers." The note is added whenever any card of the session is unresolved: when the card is
someone else's (or the story's) it says "A question from Ms. Okoro is open; ..." ("from the story" for the story's), and the
same goes for a line typed in the story pane or the side chat that is handed to the assistant.

## Tests

`tests/test_lessonquestions.py` (data, marking, state and the endpoints), `test_lessonscript.py`, `test_lessonfast.py`,
`test_school.py` (a student's moves), and in the browser `tests/lessons_desk.test.mjs` and `tests/lessons_card.test.mjs` on the
stub in `tests/lessons_page.mjs`. `tests/lessons_card_shots.mjs` writes a screenshot of every state of the card, at desktop and
phone width in the light theme and a dark one, for looking at. With no folder given it writes to a fresh temporary one and prints
its path.

The page declares `color-scheme` on the root (`light`, or `dark` for the dark themes and a dark system), so the browser's own
radios, checkboxes, inputs and scrollbars match the theme; the option controls in a card also take `accent-color: var(--accent)`.
