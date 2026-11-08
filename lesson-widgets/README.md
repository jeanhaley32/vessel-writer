# Lesson widgets

Ready-made interactive widgets for the lessons room. Each is a sandboxed html panel that
holds its own state, sends the assistant one result when the player hands it in, and can be
reset. The player never types a command to use one. The assistant does not write widget code
mid-lesson; it picks one, supplies the data, and reads the result.

| Widget | The player... | Good for |
|---|---|---|
| `sorter` | puts each card in a lane, with a few words of why | classify, triage, symptom or cause, allow or deny |
| `ranker` | orders items with up and down buttons | priority, blast radius, order of operations |
| `estimate` | enters a number and how sure they are, before the answer is shown | calibration, back-of-envelope maths |
| `shift` | decides on events that arrive on a clock, before their window closes | on-call, triage under pressure, incident response |
| `tuner` | sets window, aggregate and thresholds over a recorded series and sees pages sent | alert tuning, rate limits, anything with a threshold |
| `evidence` | opens evidence cards, marks each one, and writes a conclusion | investigations, audits, what is missing |
| `explorer` | walks an ASCII tile map (arrows, WASD, D-pad or tap), bumps people to talk, steps on `?` doors to ask for the room beyond | exploring a world that grows as the player moves; the school campus |
| `scrubber` | replays an incident minute by minute and marks moments | timelines, detection time, postmortems |

## Use

    python3 lesson-widgets/lw.py list
    python3 lesson-widgets/lw.py example sorter > cards.json     # edit, then:
    python3 lesson-widgets/lw.py put sorter --panel wall --tab Wall --title "The Alert Wall" --data cards.json
    python3 lesson-widgets/lw.py reset --panel wall              # clears what the player entered
    python3 lesson-widgets/lw.py remove --panel wall

`put` joins `widgets/_base.html` and the widget into one html panel and sends it to the running
lesson (`--url` for a writer that is not on 127.0.0.1:8791). The widget's data schema is in the
comment at the top of its file; `examples/` holds a sample of each.

## What comes back

Each widget calls `lesson.act(value)`, which the page forwards as the player's action on that
panel and the assistant receives as `[lesson ... panel <id>] ... used the panel: {...}`. The
page refuses an action over 2000 bytes, so a submit is trimmed to fit (`send()` in the base)
and the widgets keep their free text short. Submits happen once. `sorter` and `evidence` also
send `{ask: id}` or open events only when the player asks.

## Rules for the next widget

- Fragment only: no `<html>`, no external requests (the frame's CSP forbids them). Text goes in
  through `textContent`, never `innerHTML`, since card text is data.
- Take the page's colours from the CSS variables (`--ink`, `--accent`, `--hair`, ...) so it
  follows the player's theme.
- Keep state in the widget and send once. The page's rate limit is one action a second.
- Honour `data.nonce`: a changed nonce means reset (`bind()` in the base does it).
- Add an example and a case to `test.mjs`.

## Test

    node lesson-widgets/test.mjs <playwright-core dir> <chromium>

Runs every widget in a stub of the widget frame with the same CSP and checks what each one
sends. Playwright's own Chromium works (`~/.cache/ms-playwright/chromium-*/chrome-linux64/chrome`);
the snap Chromium cannot start from a sandboxed shell.

## The explorer and its world

`explorer` draws a map; `world.py` authors it. The world is one JSON file
(`~/vessel-log/notes/writer-mud/school-world/world.json`), edited with commands, then `push`ed:

    python3 lesson-widgets/world.py room lib --tpl library --at 12,24 --size 17x8 --name "Library" --desc "..."
    python3 lesson-widgets/world.py frontier west --at 10,12 --name "A door nobody has opened"
    python3 lesson-widgets/world.py open west          # the room behind it now exists
    python3 lesson-widgets/world.py show               # ASCII dump
    python3 lesson-widgets/world.py push               # patches the campus panel; the player keeps their place

A `push` without `--reset` keeps the nonce, so the map grows under the player. `--reset` puts them back at `pos`.
The widget reports `{talk}`, `{enter}`, `{take}`, `{frontier}` and (for rooms made with `--notify`) `{entered}`,
each with `at:[x,y]`, at most one a second. Tiles: `# . , " + : ~ T = ] o ^`; `legend` in the data overrides them.
