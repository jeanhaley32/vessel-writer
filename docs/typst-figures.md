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

## Figures as documents

A document whose name ends in `.typ` is a figure: its text is what would go in a `typst` block. On the next page
(`/next`) it opens as its picture, which is where it is worked on, and the Figures pane lists them all. **Edit source**
(Ctrl Shift P) shows its text beside the picture, which follows the typing, and puts it away again. There is no Preview of a figure, as it would show the same picture.
A figure that does not compile keeps its last good picture, with Typst's message on it and a button to the line. A markdown
document draws one with an image whose target is the figure's path from the writer's root:

    ![What it shows](figures/marsh.typ)
    ![With a space in its name](<figures/north marsh.typ>)

The words in brackets are the caption. The figure is drawn again where it is embedded when it changes. Renaming or
moving a figure does not rewrite the embeds (no link between documents is rewritten). The page at `/` shows an
embed as a picture that does not load.

A flowchart there can be edited on its picture: click a box or an arrow for what can be done with it, double click to
rename, drag to move (Ctrl lets go of the grid, Alt leaves a copy), pull an arrow out of one of the points round a box, Tab and the
arrow keys for the same without a mouse. V, R, O, D, T, A and H choose, add a box, an ellipse, a diamond or text, draw an arrow and
move the canvas; **?** lists all the keys. They are the picture's while nothing is being typed anywhere. The bar of what is
chosen has how it looks, what it is joined to, then **More** (a box after it, duplicate, lining up, to the front and the back,
"Reset place and size", its layer) and Delete.

**Boundaries** (areas in the source, see "Areas"): F or the Boundary tool draws one, and with boxes chosen puts it round them. A box
or another boundary dropped with its middle in one joins it, and dragged out leaves it; with Ctrl it is only moved. It is taken hold
of by its title or its border and goes with all that is in it; a press on nothing in it chooses it, and a drag from there frames
boxes. Its menu has its background, or none, and Delete with or without what is in it. "Arrange again" changes places only: sizes stay.

**Layers**: the Layers button opens a list of them, the front one at the top: hide, lock, drag to another place, double click to
rename. New things go into the marked one, or the nearest that is seen and not locked. "Move to layer" under More in the bar of what is chosen
takes a boundary with what is in it, and an arrow stays in the front layer of its two ends. ] and [ bring to the front and send to
the back within a layer. What was in a deleted layer is in the one below.

Every action is a small edit of the source, written at once, so Ctrl Z takes it back, there is nothing to save, and the
rest of the text stays as it was written. The picture shows it at once too, and is drawn by Typst when nothing has been done for a
second or so. Dragging a box gives a place to that box only. Adding, joining or deleting gives every box the place it has, as the
layout would otherwise put them elsewhere; "Arrange again" in the Chart menu, to the right, down, to the left or up, gives them all
back to it. The arrows at the sides of a chosen box add a joined one like it there, or join it to the one that is there already;
dragged, they are where an arrow is pulled from. A chart whose boxes or arrows come from code (a variable, a loop), and a figure that is no flowchart, says that it is
edited in its source.

For what is built over the picture, `static/next/figure-view.js` says what it offers: the source, replacing a range
of it as one edit, a place for a toolbar and an event for each new drawing. `static/next/figure-kits.js`, the palette of
a kit's pieces, says at its top how an editor takes over where a dragged piece is put down.

## The helpers

| Call | Draws |
|---|---|
| `flow(nodes, edges: (), dir: "right", gap: auto, check: false, kit: none, key: false, areas: (), layers: ())` | a flowchart, laid out for you |
| `kit(name:, pieces: (), arrows: ())` | the pieces a flowchart can name, see "Component kits" below |
| `seq(who, steps)` | a sequence diagram |
| `callout(kind, body, title: auto)` | a boxed note |
| `timeline(..events, dir: "right")` | events along a line |
| `dia(n)`, `tint(colour)`, `theme` | the theme's colours |

### flow

`nodes` is a list of `("id", "Label", ..options)`. The options, in any order, are a shape
(`"rect"` the default, `"pill"`, `"diamond"`, `"circle"`, `"ellipse"`, `"hex"`, `"io"`, `"db"`,
`"house"`, `"chevron"`, or `"text"` for words with no box) and a colour number 1 to 6. Left alone, a diamond is colour 2, a pill or
circle is 3, a database is 5, text has the ink of the page, everything else 1. A node may also have its place and its size, see
"Placing and sizing by hand" below.

`edges` is a list of `("from", "to", "label", ..flags)`. The label is optional. Flags: `"dashed"`,
`"plain"` (no arrowhead), `"both"` (arrowheads at both ends). With no `edges` the nodes are chained in
order, all but text; `edges: none` draws no arrows. An edge may also say where it leaves and arrives and how it
looks, see "Arrows from point to point" below.

You need no coordinates. List the nodes in reading order; the layout puts each one a step
after the nodes that point to it and spreads a fork around its parent. An edge back to a node that
comes earlier in the list is drawn as a curved loop-back. `dir` is `"right"`, `"down"`, `"left"` or
`"up"`. Ids are plain strings and an unknown id in an edge is an error that names it.

The layout works from measured sizes, so long text does not need managing by hand:

- The space between two steps grows to hold the longest edge label across it, so a label never lands on a node.
- Nodes on the same step are spaced by their real size, so a wide diamond does not touch its neighbour.
- An edge that skips a step, or a loop-back over several, runs round the nodes in between (out through a free
  column) instead of through them. An edge into a step beside a wide node bends in the gap for the same reason.
- An edge into a `"db"` ends on the cylinder's rim, with its arrowhead showing, from every direction.

`gap:` sets the space between nodes (a length, or `(x, y)`); the default is `(34pt, 18pt)` going right or left
and `(18pt, 28pt)` going down or up. `check: true` turns an overlap (two nodes, a label on a node, an edge
through a node) into an error that names the culprits, which is useful while a figure is being drawn.

#### Placing and sizing by hand

A figure that the layout has nearly right can be cleaned up by hand: one more item in a node's list, a
dictionary with the place of the box, its size, or both. The rest of the chart stays automatic.

```typst
#flow((
  ("req", "Request", "pill"),
  ("auth", "Signed in?", "diamond"),
  ("load", "Load profile", (size: (90pt, 34pt))),
  ("audit", "Audit log", "db", 5, (at: (100pt, 80pt), size: (90pt, 40pt))),
), edges: (
  ("req", "auth"), ("auth", "load", "yes"), ("auth", "audit", "always", "dashed"),
))
```

- `at: (x, y)` is where the **middle** of the box goes: x to the right, y down the page, as lengths (`120pt`,
  `4cm`, negative ones too). The middle, because arrows run from middle to middle: two boxes with the same y are
  joined by a level arrow whatever their sizes, and a longer label does not push a box off its line.
- `(0pt, 0pt)` is where the automatic layout has the middle of its first step, so the first box of a chart that is
  not placed is there. Places are counted from that point only: moving one box shifts no other placed one, and the
  picture is always cut to what is drawn, so there is no margin to mind and no edge to run over.
- `size: (width, height)` is the least size of the box as drawn, point to point for a diamond. Text that needs more
  makes the box grow, about its middle, so a label is never cut. A circle takes the larger of the two.
- Placing a box moves no automatic one, which are laid out as though it were still in line (its old place stays
  free), except those it lands on: they go aside to the nearest free place on their step.
- An arrow to or from a placed box is straight, and goes round when another box is in the way. Two arrows between
  the same two boxes are drawn apart. Where one box covers the other there is no room for an arrow, and none is drawn.
- Places are between -5000pt and 5000pt and sizes up to 2000pt. Anything else is an error that names the node.

Other keys in the dictionary are let through and draw nothing.

#### Arrows from point to point

An edge takes a dictionary too, for where it takes hold of each box and how it looks:

```typst
#flow((
  ("in", "Order", "pill"),
  ("check", "In stock?", "diamond"),
  ("pack", "Pack"),
  ("note", "Weekdays only, before four", "text", (at: (240pt, 60pt), size: (80pt, 20pt))),
), edges: (
  ("in", "check"),
  ("check", "pack", "yes", (colour: 3, width: 1.5pt)),
  ("check", "in", "no, ask again", (from: "bottom", to: "bottom", line: "dotted", colour: 6)),
  ("note", "pack", "", "plain", (from: "top", to: "bottom")),
))
```

| Key | Is | Left out |
|---|---|---|
| `from`, `to` | the point of the box: `"top"`, `"right"`, `"bottom"`, `"left"`, `"top-left"`, `"top-right"`, `"bottom-left"`, `"bottom-right"`, or `"auto"` | `"auto"`, wherever the arrow meets the box |
| `heads` | `"end"`, `"start"`, `"both"` or `"none"` | `"end"` |
| `line` | `"solid"`, `"dashed"` or `"dotted"` | `"solid"` |
| `colour` | 1 to 6 | the grey of the other arrows |
| `width` | a length, 0.1pt to 10pt | `0.9pt` |

- A point is on the outline as drawn (the tip of a diamond, the rim of a circle or a database), and goes with the box when
  it is moved or resized.
- An arrow leaves a point the way the point faces: straight if the other box is that way, else in square turns round the
  boxes. One end can have a point and the other `"auto"`.
- The flags mean what they did: `"dashed"` is `line: "dashed"`, `"plain"` is `heads: "none"`, `"both"` is `heads: "both"`.
  Where both are given the later one counts. For a flag with no label, give an empty one: `("a", "b", "", "dashed")`.

#### Text beside the chart

A node of shape `"text"` is words with no box, placed, sized and coloured like any other, and arrows can run to it. With a
`size` the words wrap at its width (or at their longest word). Text that has a place and no arrow is left out of the
automatic layout altogether.

#### Areas

An area is a titled frame behind some of the boxes, to say that they belong together: a machine and the programs on
it. `areas` is a list of `("id", "Title", (what it holds), ..options)`:

```typst
#flow((
  ("user", "Customer", "pill"),
  ("web", "Web app"),
  ("orders", "Orders"),
  ("db", "Orders store", "db"),
  ("pay", "Payments"),
), edges: (
  ("user", "web"), ("web", "orders"), ("orders", "db"), ("orders", "pay", "charge"),
  ("pay", "bank", "settle"),
), areas: (
  ("cloud", "In the cloud", ("web", "orders", "db", "money")),
  ("money", "Payments network", ("pay",), (colour: 2)),
  ("bank", "The bank", ()),
))
```

- **An area holds what it names and nothing else**: ids of boxes and of other areas. A box that lies on a frame is not
  in it for that. An id that is not there, areas that hold each other, and one thing in two areas are errors that say
  which. A list with one id needs a comma after it: `("pay",)`.
- A frame is drawn round what it holds, with its title at the top left, and grows with it. An empty area has a size of
  its own and takes a place in the layout like a box.
- A title that an arrow would run through goes to another corner of the frame: top right, then bottom left, then bottom
  right. Where all four are crossed it stays at the top left, over the arrows, on a patch of the area's own tint.
- The options are a dictionary: `colour` 1 to 6 (else a quiet grey), which is that of its line, its title and, lighter, its
  background, `fill: none` for no background, `at` and `size` as a box's, `layer`, and with a kit
  `kind`. Other keys draw nothing.
- With `at` and `size` the area has that frame, `at` being its middle, but it is never smaller than what it holds needs:
  it reaches out to that. `size` alone is about the middle of what it holds, `at` alone is for a frame as large as needed.
- Areas are painted behind the arrows and boxes of their layer, the outer one furthest back.
- **An arrow may join an area** as it joins a box: its id in an edge. It takes hold of the frame, level with the other
  end where it can, or at the point `from` or `to` names. An area earlier or later than a box in the order of the boxes
  counts as its first box does. No arrow is drawn between an area and something in it.

**Automatic layout.** What an area holds is brought together, and boxes and areas that are not in it are set clear of its
frame, so a chart with no places given has no stranger inside a frame. That cannot be kept where places or frames are given
by hand: a frame reaches round its boxes wherever they were put, whatever else is there, and a box placed in it, or an
automatic one that was not told to move, is inside it. No error is made of that, but `check: true` says which box lies in
which area. Giving a box a place still moves no other box. A long arrow may cross a frame it has nothing to do with.

#### Layers

`layers` names them from back to front, each a name or `("name", (hidden: true, locked: true))`. A box, an arrow and an
area say theirs with `layer:` in their dictionary; **without one a thing is in the first layer**.

```typst
#flow((
  ("web", "Web app"),
  ("api", "API"),
  ("db", "Store", "db"),
  ("cache", "Cache", "db", (layer: "Planned")),
), edges: (
  ("web", "api"), ("api", "db"),
  ("api", "cache", "warm", "dashed", (layer: "Planned")),
), areas: (
  ("host", "One machine", ("web", "api", "db")),
), layers: ("Today", ("Planned", (hidden: false))))
```

- Everything in a later layer is in front of everything in an earlier one. Within a layer the order of the list is the
  order on the picture, so the later of two entries is in front.
- A hidden layer is not drawn, nor is an arrow that ends on something in it. Nothing else moves: hidden boxes keep
  their room in the automatic layout, and a frame is still round what it holds, seen or not. An arrow routed by places
  given by hand goes round only the boxes that are seen. The key lists only what is seen.
- `locked` draws nothing differently. It is for the editor.
- A name that is not in `layers` is an error. Without `layers`, a `layer` draws nothing, as any other unknown key.
- A chart with no `edges` has its arrows in the first layer, as they say nothing.

### Component kits

A kit is a set of ready-made boxes, arrows and areas. A chart names the kit, and a node, an edge or an area takes a
`kind` from it in its dictionary:

```typst
#flow(kit: "Architecture", key: true, (
  ("reader", "Reader", (kind: "person")),
  ("web", "Web app", (kind: "app")),
  ("orders", "Orders", (kind: "service")),
  ("store", "Orders store", (kind: "db")),
  ("jobs", "Jobs", (kind: "queue")),
), edges: (
  ("reader", "web", (kind: "request")),
  ("web", "orders", (kind: "request")),
  ("orders", "store", (kind: "request")),
  ("orders", "jobs", "order placed", (kind: "message")),
), areas: (
  ("host", "One server", ("web", "orders", "jobs"), (kind: "host")),
))
```

- The piece gives the box its shape, colour, size and, if it has one, its drawing. **What the node says itself wins**:
  `("x", "Name", "pill", 4, (kind: "db"))` is a pill in colour 4. A node that says a shape does not take the piece's
  own drawing either.
- An arrow kind gives the edge its line, heads, colour and width, and again the edge's own flags and keys win.
- An area kind gives the area its line and colour, and its own `colour` wins.
- `key: true` draws under the chart what each piece, area kind and arrow kind in it means: only those seen, in the kit's
  order. It needs a kit. A box, an arrow or an area with no `kind` is not in the key.
- Write the kit's name in the call as plain text (`kit: "Architecture"`): the server reads it there to hand the kit to
  the compile. A figure can name up to four. A kit or a kind that is not there is an error that says what there is.
- With no `kit`, a `kind` in text draws nothing, as any other unknown key.
- A chart with no nodes draws as a dashed box that says it is empty.

The **Architecture** kit is built in: `person`, `app`, `service`, `worker`, `db`, `queue`, `cache`, `gateway` and
`outside`, the arrows `request` (solid) and `message` (dashed), and the areas `host` (a machine or host), `network`
(dotted) and `external` (outside our control, dashed). Colour 3 is people, 1 programs, 5 data, 2 outside.

#### A kit of your own

A kit is the document `kits/<name>.typ`, written and versioned like any other. It is one call with plain data:

```typst
#kit(
  name: "Network",
  pieces: (
    (id: "host", name: "Host", shape: "rect", colour: 1, meaning: "A machine", size: (80pt, 30pt)),
    (id: "disk", name: "Disk", colour: 5, meaning: "A disk", draw: (label, colour) => box(
      inset: 8pt, radius: 12pt, stroke: (paint: colour, thickness: 2pt), label)),
    (id: "sun", name: "Sun", meaning: "Outside", draw: circle(radius: 10pt, fill: tint(dia(2)))),
  ),
  arrows: (
    (id: "cable", name: "Cable", heads: "none", width: 2pt),
    (id: "radio", name: "Radio", line: "dotted", colour: 4, meaning: "Over the air"),
  ),
  areas: (
    (id: "room", name: "Room", line: "dashed", colour: 2, meaning: "In one room"),
  ),
)
```

| Of a piece | Is | Left out |
|---|---|---|
| `id` | what a node's `kind` says | needed |
| `name`, `meaning` | on its button, and in the key | the id; the name |
| `shape` | any of `flow`'s shapes but `"text"` | `"rect"` |
| `colour` | 1 to 6 | as the shape's |
| `size` | `(width, height)`, as a node's | as its text needs |
| `group` | a word for what it belongs with | none |
| `draw` | a drawing of its own in place of the shape: content, with the label set under it, or a function `(label, colour) => content` that places the label itself | the shape |

An arrow kind has `id`, `name`, `meaning`, `line` (`"solid"`, `"dashed"`, `"dotted"`), `heads` (`"end"`, `"start"`,
`"both"`, `"none"`), `colour` and `width`. An area kind has `id`, `name`, `meaning`, `line` and `colour`. A list with
one item needs a comma after it.

Opened on its own, a kit draws as a sheet of its pieces. A document `kits/Architecture.typ` takes the place of the
built-in one. A kit is compiled in the same sandbox as a figure, under the same size, package and time limits, and can
be read by whoever can read the document: a deleted one is gone, and one in a hidden folder is in no list.

On the next page, **New figure, From a kit** makes a blank chart with its key on. Under a figure that names a kit are
its pieces: a click (or a tap) adds one at a free place, unjoined, and one dragged onto the picture is put where it is let
go. Both show at once. On the picture a piece keeps its kit's look while it is moved or renamed, another shape or colour is
the box's own from then on, and its piece's own shape chosen again takes that off. An arrow pulled there is of the kit's
first kind, and its **Kind** menu has the others by what they mean. **New piece** writes one
into the kit, **Copy to edit** makes the document of a built-in kit, and **Edit kit** opens its text, which is where a
piece gets a drawing of its own.

#### As one file

The `.typ` button beside Download, on a figure, saves it with everything it needs: the helpers below, the kits it
names, then its own text (`GET /api/export?path=figures/x.typ&standalone=1`). `typst compile x.typ` draws it with no
writer, given the Typst version and packages the file's first lines name, in the light theme's colours.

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

A decision ladder. The "yes" edge from the first diamond skips a step, so it goes round the second:

```typst
#flow(dir: "down", (
  ("tick", "Cull tick", "pill"),
  ("small", "Library under 50 items?", "diamond"),
  ("fav", "Favourite, or played in 30 days?", "diamond"),
  ("keep", "Keep everything", "pill"),
  ("drop", "Drop the oldest", "hex", 6),
), edges: (
  ("tick", "small"), ("small", "keep", "yes"), ("small", "fav", "no"),
  ("fav", "keep", "yes"), ("fav", "drop", "no"),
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

## For whoever builds an editor on it

`POST /api/typst/render` with `{"source", "theme", "parts": true}` draws a flowchart whose boxes and arrows can be told
apart. The SVG looks the same, and each part has a number in one of its stroke attributes, the position of the node or
edge in its list (for a chart with no `edges`, of the arrow in the chain):

| Part | Where the number is |
|---|---|
| node i | an invisible rectangle, `stroke-miterlimit="100000"` + i: the box in the units of `at` and `size` |
| the least size of node i | the same with 200000 + i, about the same middle: what its text needs |
| the label of edge k | the same with 300000 + k |
| `(0pt, 0pt)` | the same with 400000: the top left corner of the rectangle |
| the points of node i | an invisible eight-sided shape, 500000 + i: the points from `"top"` clockwise |
| the words of node i, of edge k | an invisible speck inside the group of their outlines, 600000 + i and 700000 + k |
| edge k | its line and heads, `stroke-width` as asked for + (k + 1) millionths |
| area j | an invisible rectangle, 800000 + j: its frame |
| what area j needs | the same with 900000 + j: the least frame for what it holds, which need not share its middle |
| the title of area j | the same with 1000000 + j, in whichever corner it is |
| the points of area j | an eight-sided shape, 1100000 + j, as a node's |
| the groups of area j | a speck inside the group of its title, 1200000 + j, and inside that of its frame, 1300000 + j |

What is in a hidden layer has no marks, and an arrow that is not drawn has no line. `j` and `i` count all of a list,
hidden or not. `readPicture(svg, { boxes, arrows, areas, hidden })` of `flow-picture.js` takes `hidden` from
`hiddenOf(flow)` of `flow-model.js`, gives null for those, and null altogether when anything else is missing or extra.

`GET /api/typst/kits` lists the kits, `GET /api/typst/kit?name=` answers one's text, pieces, arrow kinds and area kinds, and
`POST /api/typst/kit {text}` says what a text would hold before it is saved (`backend/extensions/typst_kit_routes.py`).
A kit's key is outside the parts and moves none of them.

One unit of the drawing's `viewBox` is 1pt, so the scale to the page is the drawn width over the `viewBox`'s. Reading them
is `static/next/flow-picture.js`, and `static/next/flow-model.js` finds the same nodes, edges, areas and layers in the
source.

### Changing areas and layers (`flow-model.js`)

`readFlow` gives `areas` (`id`, `title`, `holds`, `colour`, `line`, `kind`, `at`, `size`, `layer`) and `layers` (`name`,
`hidden`, `locked`), and `layer` on every node and edge (a name, or null for the first). `areaOf`, `holderOf`, `heldBy`,
`layerOf` and `hiddenOf` answer what is where. Each change below answers patches for `edit`; a box or an area is named by
its id, an arrow by its place in the list.

| Call | Does |
|---|---|
| `addArea(flow, { id, title, holds, colour, kind, at, size, layer })` | a new area; what it holds leaves where it was, and where that was one area, the new one goes in it |
| `renameArea(flow, id, title)`, `renameId(flow, id, to)` | a title; an id, of a box or an area, with its arrows and its area following |
| `removeAreas(flow, ids)` | the areas and their arrows go; what they held goes to the area around, if any |
| `putIn(flow, area, ids)`, `takeOut(flow, ids)` | into an area; out of it, one step, into the area around |
| `moveArea(flow, id, [dx, dy], { nodes, areas })` | places for everything in it, from the middles the picture has, in one edit |
| `setArea(flow, id, { at, size, colour, kind })` | its frame and options, null for none |
| `addNode(flow, node, { area })` | a new box already in an area; `node.layer` puts it in a layer |
| `addLayer(flow, name, { at, hidden, locked, base })` | a new layer, in front unless `at` says; a chart with none gets `base` for what it has |
| `renameLayer`, `removeLayer(flow, name)`, `moveLayer(flow, name, to)` | what was in a deleted one goes to the layer below; moving one changes no thing's layer |
| `hideLayer(flow, name, on)`, `lockLayer(flow, name, on)` | hide, show, lock, unlock |
| `setLayer(flow, name, { nodes, areas, edges })` | the layer of things |
| `toFront(flow, what, id)`, `toBack(flow, what, id)` | `what` is `"node"`, `"edge"` or `"area"`: moves the entry, within its layer |
| `inTurn(flow, ..makes)` | several changes, each made to what the one before left, as one edit |

Deleting a box takes it out of its area. Use `inTurn` for two changes that touch one list: patches made from the same
source may overlap. The order of the boxes also steers the automatic layout, so an editor gives them their places before
`toFront` or `toBack` on a box, as it does before adding one.

## For whoever runs it

`tools/typst_seed.py` installs the pinned Typst and the three packages (and the two they need) into
`~/.local/share/vessel-writer/typst`, checking each download against `backend/extensions/typst/typst.lock`.
It is the only step that uses the network; compiles run in a sandbox that has none. The template is
`backend/extensions/typst/house.typ`, put in front of every figure; editing it changes the cache key, so
old drawings are not reused. Settings are environment variables, all optional: `WRITER_TYPST_HOME`,
`WRITER_TYPST_BIN`, `WRITER_TYPST_PACKAGES`, `WRITER_TYPST_TIMEOUT` (5), `WRITER_TYPST_MEMORY_MB` (1536),
`WRITER_TYPST_MAX_SOURCE` (20480), `WRITER_TYPST_CACHE_MB` (64), `WRITER_TYPST_PARALLEL` (2).

## Running it on another machine

Seed once, with the network, as the user the server runs as:

    python3 tools/typst_seed.py                # into WRITER_TYPST_HOME, default ~/.local/share/vessel-writer/typst
    python3 tools/typst_seed.py --dest DIR     # or somewhere else (then set WRITER_TYPST_HOME=DIR for the server)

The seeder picks the Typst binary for the machine from the lock: Linux or macOS, x86_64 or arm64
(`x86_64-unknown-linux-musl`, `aarch64-unknown-linux-musl`, `aarch64-apple-darwin`, `x86_64-apple-darwin`).
Anything else stops with a message naming what is supported. The download is refused unless its sha256
matches the lock, and the unpacked binary is checked again. On macOS the seeder also removes
`com.apple.quarantine` from the unpacked binary if the download left it there, and from nothing else. The
packages are the same on every platform.

Then start the server as usual. A figure that cannot be drawn says why, as a 503, and never runs unsandboxed.

| | Linux | macOS |
|---|---|---|
| Sandbox | `bwrap` (bubblewrap), every namespace unshared | `sandbox-exec` running a profile that denies everything and allows only what a compile reads |
| Needs | `bwrap`, `prlimit` (util-linux), and unprivileged user namespaces (`sysctl kernel.unprivileged_userns_clone`, or AppArmor allowing bwrap on newer Ubuntu) | `sandbox-exec` (ships in `/usr/bin`; Apple marks it deprecated but it is what the system's own tools still use) and `ps` |
| Network | none | none (`deny network*`) |
| Writes | none | none, except `/dev/null`; the drawing returns on stdout |
| Memory limit | `prlimit --as`, enforced by the kernel: the compile fails to allocate | polled: the server reads the compile's resident size every 0.1 s and kills it over the limit |
| If the server dies mid-compile | `--die-with-parent` ends it | a CPU-time ceiling in the child ends it (no counterpart to die-with-parent) |
| Time limit | 5 s wall clock, whole process group killed | the same |

The macOS memory limit is the weaker of the two, and deliberately said so. `RLIMIT_AS` and `RLIMIT_DATA`
are accepted by macOS and not enforced, so they are not set; what the kernel does enforce there is no core
file and the CPU ceiling. The poll catches a compile that grows, but a compile that allocates faster than
a tenth of a second can pass the limit before the next look (the 5 s wall clock still ends it). It counts
resident memory, where Linux counts address space, so the same `WRITER_TYPST_MEMORY_MB` means a little more
room on macOS.

Overrides for the sandbox tools, if they are not on `PATH`: `WRITER_TYPST_BWRAP`, `WRITER_TYPST_SANDBOX_EXEC`.

On macOS the profile is `SANDBOX_PROFILE` in `backend/extensions/typst_figures.py`, with a comment for each
rule. If a Mac refuses to compile (a 422 whose message is not a Typst error, or a crash with no output),
read what the sandbox denied:

    log show --last 2m --predicate 'sender == "Sandbox"'

The server cannot start `sandbox-exec` from inside another sandbox (an app that is itself sandboxed gets
"Operation not permitted"); run it from a normal terminal or a launchd agent.

The compile tests (`.venv/bin/python -m unittest tests.test_typst_figures`) run against whatever
sandbox the machine has, so a Mac exercises the real profile; the tests that build the command lines and
the profile for both systems run anywhere.

On an instance run with `WRITER_GUEST=1`, the guest role is held to an allowlist in `backend/guest.py`, and
`/api/typst/render` is not on it: a guest's request for a figure gets a 404 before it reaches the renderer,
while the owner's session and the assistant's token still draw figures there. To let guests have figures the
route has to be added to that allowlist on purpose; installing Typst on the machine does not do it.
