# Typst figures

A fenced block tagged `typst` in a document or in the chat is drawn as a figure, in the writer's own
colours, on the server. This page is for the author of the block, usually the assistant: what to write
and what the helpers do, so a figure is a few lines.

Use mermaid for a quick diagram that needs no care. Use `typst` when the figure should follow the
theme, when you want a sequence, a timeline or a callout in the house style, or when mermaid's
layout will not do. Everything below needs no import.

## The rules

- Write the figure, nothing else: no `#set page`, no `#import "house.typ"`. Both are already there.
- Imports work for exactly these, and nothing else resolves (no network, no files):
  `@preview/fletcher:0.6.0`, `@preview/chronos:0.3.0`, `@preview/cetz:0.5.3`.
- Source up to 20 KB, drawing up to 2 MB, 5 seconds to compile. Only the first page is drawn.
- Colours come from the theme the reader has chosen. Use `dia(1)` to `dia(6)` for categories, and
  `theme.ink`, `theme.ink-soft`, `theme.paper`, `theme.heading`, `theme.link`, `theme.code`,
  `theme.quote`, `theme.line`. Do not hardcode colours: a figure in black would vanish on a dark theme.
- An error shows under the figure with Typst's message. Its line numbers count from the first line of
  your block.

## The helpers

| Call | Draws |
|---|---|
| `flow(nodes, edges: (), dir: "right")` | a flowchart, laid out for you |
| `seq(who, steps)` | a sequence diagram |
| `callout(kind, body, title: auto)` | a boxed note |
| `timeline(..events, dir: "right")` | events along a line |
| `dia(n)`, `tint(colour)`, `theme` | the theme's colours |

### flow

`nodes` is a list of `("id", "Label", ..options)`. The options, in any order, are a shape
(`"rect"` the default, `"pill"`, `"diamond"`, `"circle"`, `"ellipse"`, `"hex"`, `"io"`, `"db"`,
`"house"`, `"chevron"`) and a colour number 1 to 6. Left alone, a diamond is colour 2, a pill or
circle is 3, a database is 5, everything else 1.

`edges` is a list of `("from", "to", "label", ..flags)`. The label is optional. Flags: `"dashed"`,
`"plain"` (no arrowhead), `"both"` (arrowheads at both ends). With no `edges` the nodes are chained in
order.

You never give coordinates. List the nodes in reading order; the layout puts each one a step
after the nodes that point to it and spreads a fork around its parent. An edge back to a node that
comes earlier in the list is drawn as a curved loop-back. `dir` is `"right"`, `"down"`, `"left"` or
`"up"`. Ids are plain strings and an unknown id in an edge is an error that names it.

### seq

`who` is a list of names, each a string or `("name", "Shown as", "actor")`; the third item is a
chronos shape (`"participant"`, `"actor"`, `"database"`, `"queue"`, `"collections"`, ...).
`steps` is a list in order:

- `("from", "to", "text")`, with `"reply"` after it for a dashed return or `"async"` for an open arrow
- `("#note", "who", "text")`, a note over a participant

A message from a name to itself is drawn as a self-call.

### callout

`callout("note")[body]`. Kinds: `"note"`, `"tip"`, `"warn"`, `"danger"`, `"info"`, or a colour number
for a box with no heading. `title:` replaces the heading, `title: none` drops it. `width:` sets the
measure (24em).

### timeline

`timeline(("When", "What", "detail", 2), ..)`: the detail and the colour number are optional, and
each event takes the next theme colour unless it names one. `dir: "down"` stacks them in a column.

## Examples

A request path with a decision, a store and a loop-back:

```typst
#flow((
  ("req", "Request", "pill"),
  ("auth", "Signed in?", "diamond"),
  ("load", "Load profile"),
  ("cache", "Cache", "db"),
  ("deny", "Reject 401", "pill", 6),
  ("out", "Respond", "pill"),
), edges: (
  ("req", "auth"), ("auth", "load", "yes"), ("auth", "deny", "no"),
  ("load", "cache", "miss", "dashed"), ("load", "out"), ("cache", "out"),
  ("out", "req", "next", "dashed"),
))
```

The same idea running down the page, with colours picked by hand:

```typst
#flow(dir: "down", (
  ("fetch", "Fetch feed", 1),
  ("parse", "Parse", 1),
  ("ok", "Valid?", "diamond"),
  ("store", "Store", "db", 3),
  ("log", "Log and skip", "pill", 6),
  ("done", "Notify", "pill"),
), edges: (
  ("fetch", "parse"), ("parse", "ok"), ("ok", "store", "yes"), ("ok", "log", "no"),
  ("store", "done"), ("log", "done"),
))
```

A sequence with a database and a note:

```typst
#seq(("Browser", "API", ("db", "Postgres", "database")), (
  ("Browser", "API", "POST /login"),
  ("API", "db", "SELECT user", "async"),
  ("#note", "db", "index hit"),
  ("db", "API", "row", "reply"),
  ("API", "API", "sign JWT"),
  ("API", "Browser", "200 + cookie", "reply"),
))
```

Two callouts:

```typst
#callout("warn")[Takes the *write lock*. Do not call it from a hot path.]
#v(6pt)
#callout("tip", title: "Faster")[Batch the inserts: one lock for the lot.]
```

Timelines, along and down:

```typst
#timeline(
  ("2026 Q1", "Kickoff", "scope agreed"),
  ("2026 Q2", "Alpha"),
  ("2026 Q3", "Beta", "10 users", 2),
  ("2026 Q4", "Launch"),
)
#v(12pt)
#timeline(dir: "down", ("Mon", "Plan"), ("Tue", "Build", "two services"), ("Fri", "Ship"))
```

## When the helpers are not enough

CeTZ and fletcher are available for drawing by hand. Import them, and take colours from the theme:

```typst
#import "@preview/cetz:0.5.3"
#cetz.canvas({
  import cetz.draw: *
  for (i, x) in (0, 3, 6).enumerate() {
    circle((x, 0), radius: 0.7, fill: tint(dia(i + 1)), stroke: 1pt + dia(i + 1), name: "c" + str(i))
    content((x, 0), [#(i + 1)])
    if i > 0 { line("c" + str(i - 1), "c" + str(i), stroke: theme.ink-soft, mark: (end: ">")) }
  }
})
```

## For whoever runs it

`tools/typst_seed.py` installs the pinned Typst and the three packages (and the two they need) into
`~/.local/share/vessel-writer/typst`, checking each download against `backend/extensions/typst/typst.lock`.
It is the only step that uses the network; compiles run in a sandbox that has none. The template is
`backend/extensions/typst/house.typ`, put in front of every figure; editing it changes the cache key, so
old drawings are not reused. Settings are environment variables, all optional: `WRITER_TYPST_HOME`,
`WRITER_TYPST_BIN`, `WRITER_TYPST_PACKAGES`, `WRITER_TYPST_TIMEOUT` (5), `WRITER_TYPST_MEMORY_MB` (1536),
`WRITER_TYPST_MAX_SOURCE` (20480), `WRITER_TYPST_CACHE_MB` (64), `WRITER_TYPST_PARALLEL` (2).
