// House figures for vessel-writer's ```typst fences. Prepended to every compile as
// `#import "house.typ": *` and `#show: house`; the author writes only the figure.
// Colours come from the writer's theme (sys.inputs, set by the server from tokens.css), so a
// figure follows the page between light and dark. Docs: docs/typst-figures.md.
#import "@preview/fletcher:0.6.0" as fl
#import "@preview/chronos:0.3.0" as ch

// --- theme -------------------------------------------------------------------
#let _in(key, fallback) = rgb(sys.inputs.at(key, default: fallback))
#let theme = (
  paper: _in("paper", "#faf8f3"), ink: _in("ink", "#23201a"), ink-soft: _in("ink-soft", "#6b6456"),
  heading: _in("heading", "#7a5c2e"), link: _in("link", "#0b5cad"), code: _in("code", "#2b6b2f"),
  quote: _in("quote", "#1e6470"), line: _in("line", "#23201a33"),
  dia: (
    _in("dia-1", "#1f5fa8"), _in("dia-2", "#b5531a"), _in("dia-3", "#2f7a3a"),
    _in("dia-4", "#7d3f98"), _in("dia-5", "#17707a"), _in("dia-6", "#b23a3a"),
  ),
)
// the theme's categorical colour n (1 to 6; wraps)
#let dia(n) = theme.dia.at(calc.rem(n - 1, 6))
// a colour as a soft fill: mostly the page, a little of the colour
#let tint(c, amount: 16%) = color.mix((c, amount), (theme.paper, 100% - amount), space: rgb)

#let house(body) = {
  set page(width: auto, height: auto, margin: 8pt, fill: none)
  set text(size: 10pt, fill: theme.ink)
  set par(leading: 0.5em)
  body
}

// --- flow --------------------------------------------------------------------
#let _shapes = (
  rect: "rect", pill: "pill", diamond: "diamond", circle: "circle", ellipse: "ellipse", hex: "hexagon",
  io: "parallelogram", db: "cylinder", house: "house", chevron: "chevron",
)
// category colour when the author does not pick one: decisions, terminals and stores stand apart
#let _shape-kind = (diamond: 2, pill: 3, circle: 3, db: 5)

#let _node(n) = {
  if type(n) != array or n.len() < 2 {
    panic("flow: a node is (\"id\", \"Label\", ...options), got " + repr(n))
  }
  let spec = (id: n.at(0), label: n.at(1), shape: "rect", kind: none)
  for o in n.slice(2) {
    if type(o) == int { spec.kind = o }
    else if type(o) == str and o in _shapes { spec.shape = o }
    else if type(o) == dictionary { spec += o }
    else { panic("flow: node \"" + str(spec.id) + "\" has an option I do not know: " + repr(o) + ". Shapes: " + _shapes.keys().join(", ") + "; a colour is an integer 1 to 6") }
  }
  if spec.kind == none { spec.kind = _shape-kind.at(spec.shape, default: 1) }
  spec
}

#let _edge(e) = {
  if type(e) != array or e.len() < 2 {
    panic("flow: an edge is (\"from\", \"to\", \"label\"), got " + repr(e))
  }
  let spec = (from: e.at(0), to: e.at(1), label: none, flags: ())
  if e.len() > 2 { spec.label = e.at(2) }
  if e.len() > 3 { spec.flags = e.slice(3) }
  spec
}

// Layers by longest path along edges that point forward in the node list; an edge back to an
// earlier node is a loop-back and only drawn. A node sits at the mean of its parents, a fan of
// children is spread around its parent, and a taken slot moves to the nearest free one.
#let _layout(nodes, edges) = {
  let n = nodes.len()
  let index = (:)
  for (i, s) in nodes.enumerate() { index.insert(str(s.id), i) }
  let at(id) = {
    let i = index.at(str(id), default: none)
    if i == none { panic("flow: an edge names \"" + str(id) + "\", which is not a node. Nodes: " + nodes.map(s => str(s.id)).join(", ")) }
    i
  }
  let pairs = edges.map(e => (at(e.from), at(e.to)))
  let fwd = pairs.filter(p => p.at(0) < p.at(1))
  let rank = (0,) * n
  for v in range(n) {
    for p in fwd { if p.at(1) == v { rank.at(v) = calc.max(rank.at(v), rank.at(p.at(0)) + 1) } }
  }
  let row = (0.0,) * n
  let taken = range(calc.max(..rank) + 1).map(_ => ())
  let roots = 0
  for v in range(n) {
    let parents = fwd.filter(p => p.at(1) == v).map(p => p.at(0))
    let want = 0.0
    if parents.len() == 0 {
      want = roots
      roots += 1
    } else {
      let guesses = ()
      for u in parents {
        let kids = fwd.filter(p => p.at(0) == u and rank.at(p.at(1)) == rank.at(u) + 1).map(p => p.at(1))
        let place = kids.position(k => k == v)
        guesses.push(row.at(u) + if place == none { 0 } else { place - (kids.len() - 1) / 2 })
      }
      want = guesses.sum() / guesses.len()
    }
    let free(c) = taken.at(rank.at(v)).all(t => calc.abs(t - c) > 0.99)
    let chosen = want
    for d in range(0, 2 * n + 2) {
      let hit = (want + d, want - d).find(free)
      if hit != none { chosen = hit; break }
    }
    row.at(v) = chosen
    taken.at(rank.at(v)).push(chosen)
  }
  let top = calc.min(..row)
  (rank: rank, row: row.map(r => r - top), pairs: pairs)
}

/// A flowchart. nodes: ("id", "Label", ..options) with options a shape name ("pill", "diamond",
/// "circle", "db", "io", "hex", ...) and/or a colour 1 to 6. edges: ("from", "to", "label", ..flags)
/// with flags "dashed", "plain" (no arrowhead) or "both". Without edges the nodes are chained in order.
/// dir: "right" (default), "down", "left" or "up".
#let flow(nodes, edges: (), dir: "right", gap: auto) = {
  let nodes = nodes.map(_node)
  let edges = if edges.len() == 0 {
    range(nodes.len() - 1).map(i => (nodes.at(i).id, nodes.at(i + 1).id))
  } else { edges }.map(_edge)
  let place = _layout(nodes, edges)
  let across = dir in ("right", "left")
  let coord(i) = {
    let (r, w) = (place.rank.at(i), place.row.at(i))
    if dir == "right" { (r, w) } else if dir == "left" { (-r, w) } else if dir == "down" { (w, r) } else if dir == "up" { (w, -r) }
    else { panic("flow: dir is \"right\", \"down\", \"left\" or \"up\", got " + repr(dir)) }
  }
  let name(i) = label("n" + str(i))
  let body = ()
  for (i, s) in nodes.enumerate() {
    let c = dia(s.kind)
    body.push(fl.node(
      coord(i), text(fill: theme.ink, [#s.label]), name: name(i), shape: _shapes.at(s.shape),
      fill: tint(c), stroke: 1pt + c, inset: 7pt, corner-radius: 4pt,
    ))
  }
  for (k, e) in edges.enumerate() {
    let (a, b) = place.pairs.at(k)
    let back = a >= b
    let skips = not back and place.rank.at(b) - place.rank.at(a) > 1
    let marks = if "plain" in e.flags { "-" } else if "both" in e.flags { "<->" } else { "->" }
    let stroke = 0.9pt + theme.ink-soft
    if "dashed" in e.flags { stroke = (paint: theme.ink-soft, thickness: 0.9pt, dash: "dashed") }
    let words = if e.label == none or e.label == "" { none } else { text(size: 8pt, fill: theme.ink-soft, [#e.label]) }
    body.push(fl.edge(name(a), name(b), marks, stroke: stroke, label: words,
      label-side: auto, bend: if back { if across { -35deg } else { 35deg } } else if skips { 22deg } else { 0deg }))
  }
  fl.diagram(
    spacing: if gap != auto { gap } else if across { (34pt, 18pt) } else { (18pt, 28pt) },
    ..body,
  )
}

// --- seq ---------------------------------------------------------------------
/// A sequence diagram. who: names, or ("name", "Shown as"[, "actor"|"database"|"queue"|...]).
/// steps: ("from", "to", "text"[, "reply"|"async"]) or ("#note", "who", "text").
#let seq(who, steps) = {
  let items = ()
  for (i, w) in who.enumerate() {
    let (name, shown, shape) = if type(w) == str { (w, w, "participant") } else {
      (w.at(0), w.at(1, default: w.at(0)), w.at(2, default: "participant"))
    }
    items += ch._par(name, display-name: shown, shape: shape, color: tint(dia(i + 1), amount: 22%),
      line-stroke: (paint: theme.ink-soft, thickness: 0.5pt, dash: "dashed"))
  }
  for s in steps {
    let head = s.at(0)
    if head == "#note" { items += ch._note("over", [#s.at(2)], pos: s.at(1), color: tint(dia(2), amount: 24%)) }
    else {
      let flags = s.slice(3)
      items += ch._seq(s.at(0), s.at(1), comment: s.at(2, default: none), color: theme.ink,
        dashed: "reply" in flags, end-tip: if "async" in flags { ">>" } else { ">" })
    }
  }
  ch.diagram(items)
}

// --- callout -----------------------------------------------------------------
#let _callouts = (
  note: (1, "Note"), tip: (3, "Tip"), warn: (2, "Warning"), danger: (6, "Danger"), info: (5, "Info"),
)
/// A boxed aside. kind: "note", "tip", "warn", "danger" or "info" (or a colour 1 to 6).
/// #callout("warn")[Takes the lock first.]   title: none drops the heading line.
#let callout(kind, body, title: auto, width: 24em) = {
  if type(kind) != int and kind not in _callouts {
    panic("callout: kind is one of " + _callouts.keys().join(", ") + " (or a colour 1 to 6), got " + repr(kind))
  }
  let (n, shown) = if type(kind) == int { (kind, none) } else { _callouts.at(kind) }
  let c = dia(n)
  let heading = if title == auto { shown } else { title }
  block(width: width, inset: (x: 11pt, y: 8pt), radius: 3pt, fill: tint(c, amount: 14%),
    stroke: (left: 3pt + c, rest: 0.6pt + tint(c, amount: 45%)), {
      if heading != none { text(weight: "bold", fill: c, heading); linebreak() }
      body
    })
}

// --- timeline ----------------------------------------------------------------
/// A timeline. events: ("When", "What"[, "detail"][, colour 1 to 6]). dir: "right" (default) or "down".
#let timeline(..events, dir: "right") = {
  let events = events.pos().enumerate().map(((i, e)) => {
    let rest = e.slice(2)
    let colour = rest.find(x => type(x) == int)
    (when: e.at(0), what: e.at(1), more: rest.find(x => type(x) != int), c: dia(if colour == none { i + 1 } else { colour }))
  })
  if dir == "down" {
    // fixed row heights, so the line from one dot to the next is exactly one row long
    let heights = events.map(e => if e.more == none { 22pt } else { 33pt })
    grid(columns: (auto, 14pt, auto), column-gutter: 8pt, row-gutter: 0pt, rows: heights,
      align: (right + top, center + top, left + top),
      ..events.enumerate().map(((i, e)) => (
        text(weight: "bold", fill: e.c)[#e.when],
        box(width: 100%, height: 100%, {
          if i < events.len() - 1 { place(top + center, dy: 5.5pt, line(angle: 90deg, length: heights.at(i), stroke: 1pt + theme.ink-soft)) }
          place(top + center, dy: 2pt, circle(radius: 3.5pt, fill: e.c, stroke: none))
        }),
        {
          [#e.what]
          if e.more != none { linebreak(); text(size: 8pt, fill: theme.ink-soft)[#e.more] }
        },
      )).flatten())
  } else {
    grid(columns: (auto,) * events.len(), column-gutter: 0pt, row-gutter: 5pt, align: center + top,
      ..events.map(e => box(inset: (x: 8pt), text(weight: "bold", fill: e.c)[#e.when])),
      ..events.enumerate().map(((i, e)) => box(width: 100%, height: 9pt, {
        place(center + horizon, line(length: 100%, stroke: 1pt + theme.ink-soft))
        place(center + horizon, circle(radius: 3.5pt, fill: e.c, stroke: none))
      })),
      ..events.map(e => box(inset: (x: 8pt), {
        [#e.what]
        if e.more != none { linebreak(); text(size: 8pt, fill: theme.ink-soft)[#e.more] }
      })),
    )
  }
}
