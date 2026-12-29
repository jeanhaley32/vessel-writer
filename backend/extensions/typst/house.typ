// House figures for vessel-writer's ```typst fences. Prepended to every compile as
// `#import "house.typ": *` and `#show: house`; the author writes only the figure.
// Colours come from the writer's theme (sys.inputs, set by the server from tokens.css), so a
// figure follows the page between light and dark. Docs: docs/typst-figures.md.
#import "@preview/fletcher:0.6.0" as fl
#import "@preview/chronos:0.3.0" as ch
#import "@preview/cetz:0.5.3" as _cetz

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
  io: "parallelogram", db: "dbcyl", house: "house", chevron: "chevron", text: "rect",
)
// category colour when the author does not pick one: decisions, terminals and stores stand apart
#let _shape-kind = (diamond: 2, pill: 3, circle: 3, db: 5)

// Fletcher snaps an edge to every curve a node draws, and the cylinder's lid has a front arc that is
// one of them: an edge arriving from above stopped on that arc and its head was painted over by the
// node. This is the same shape with the arc left out of the snapping outline (which is drawn without
// a `cell`), so an edge ends on the visible rim.
#let _cylinder = fl.shapes.NODE_SHAPES.at("cylinder") + (draw: node => {
  let n = node
  if "cell" not in n { n.style.rings = none }
  fl.shapes.cylinder(n)
})
#let _diagram(..args) = fl.diagram(node-dbcyl: _cylinder, ..args)

// The marks of an editable drawing. The page's editor (static/next/flow-picture.js) has to know which part of
// the picture is which box or arrow, and the drawing's text is outlines, so with the input `parts` set each
// one also carries a number in a stroke attribute that no reader sees: an invisible rectangle whose miter
// limit is the number for a box, its smallest size, a label and the origin, the same eight-sided through the
// points an arrow can take hold of, one inside the words of a box or an arrow, and a stroke width a few millionths wider for an arrow. An area has the
// same for its frame, the least it can be, its title and its points. A mark takes no room, so the drawing is the same with and without them.
#let _parts = "parts" in sys.inputs
#let _mark(code, w, h, dx: 0pt, dy: 0pt, through: none) = {
  let stroke = (paint: rgb(0, 0, 0, 0), thickness: 1pt, miter-limit: code)
  box(width: 0pt, height: 0pt, place(top + left, dx: dx, dy: dy,
    if through == none { rect(width: calc.max(w, 0.01pt), height: calc.max(h, 0.01pt), fill: none, stroke: stroke) } else { polygon(fill: none, stroke: stroke, ..through) }))
}
#let _mark-of = (node: 100000, least: 200000, label: 300000, origin: 400000, points: 500000, words: 600000, word: 700000,
  area: 800000, area-least: 900000, area-title: 1000000, area-points: 1100000, area-words: 1200000, area-frame: 1300000)

// `at` and `size` as two lengths in points, or an error that names whose they are
#let _pair(whose, key, value, low, high) = {
  let start = "flow: " + whose + ": " + key
  if type(value) != array or value.len() != 2 or value.any(v => type(v) != length) {
    panic(start + " is two lengths, like (120pt, 40pt), got " + repr(value))
  }
  let value = value.map(v => v.to-absolute())
  if value.any(v => not (v >= low and v <= high)) {
    panic(start + " must be between " + repr(low) + " and " + repr(high) + ", got " + repr(value))
  }
  value
}

#let _node(n) = {
  if type(n) != array or n.len() < 2 {
    panic("flow: a node is (\"id\", \"Label\", ...options), got " + repr(n))
  }
  let spec = (id: n.at(0), label: n.at(1), shape: "rect", kind: none, at: none, size: none, layer: none, outline: (:), wrap: none)
  for o in n.slice(2) {
    if type(o) == int { spec.kind = o }
    else if type(o) == str and o in _shapes { spec.shape = o }
    else if type(o) == dictionary {
      // a key that is not known here is let through: a chart may carry more about a node than this draws
      for (k, v) in o { if k in ("id", "label", "shape", "at", "size", "layer") or k == "kind" and type(v) == int { spec.insert(k, v) } }
    }
    else { panic("flow: node \"" + str(spec.id) + "\" has an option I do not know: " + repr(o) + ". Shapes: " + _shapes.keys().join(", ") + "; a colour is an integer 1 to 6") }
  }
  if spec.kind == none and spec.shape != "text" { spec.kind = _shape-kind.at(spec.shape, default: 1) }
  if spec.at != none { spec.at = _pair("node \"" + str(spec.id) + "\"", "at", spec.at, -5000pt, 5000pt) }
  if spec.size != none { spec.size = _pair("node \"" + str(spec.id) + "\"", "size", spec.size, 0pt, 2000pt) }
  spec
}

// How far the slanted part of a shape reaches (a skewed side, a point, a roof, a lid) when the shape is drawn
// `size` large and `least` is what it takes to hold its text: its usual share of the room there is, and never
// so much that the text would need more than `size`.
#let _slant(shape, least, size) = {
  let ((w, h), (lw, lh)) = (size, least)
  if shape == "io" { calc.min(h * calc.tan(20deg), (w - lw) / 1.5 + lh * calc.tan(20deg)) }
  else if shape == "hex" { calc.min(h * calc.tan(30deg), (w - lw) / 0.8 + lh * calc.tan(30deg)) }
  else if shape == "house" { calc.min(w / 2 * calc.tan(10deg), h - lh + lw / 2 * calc.tan(10deg)) }
  else if shape == "chevron" { calc.min(w / 2 * calc.tan(10deg), (h - lh) / 1.6 + lw / 2 * calc.tan(10deg)) }
  else if shape == "db" { calc.min(w / 2 * calc.sin(8deg), (h - lh) / 1.5 + lw / 2 * calc.sin(8deg)) }
  else { 0pt }
}

// What fletcher has to be told for a shape to be drawn exactly `size` large.
#let _outline(shape, least, size) = {
  let ((w, h), slant) = (size, _slant(shape, least, size))
  if shape == "circle" { (radius: w / 2) }
  else if shape == "io" { (width: w - 1.5 * slant, height: h, angle: calc.atan(slant / h)) }
  else if shape == "hex" { (width: w - 0.8 * slant, height: h, angle: calc.atan(slant / h)) }
  else if shape == "house" { (width: w, height: h - slant, angle: calc.atan(slant / (w / 2))) }
  else if shape == "chevron" { (width: w, height: h - 1.6 * slant, angle: calc.atan(slant / (w / 2))) }
  else if shape == "db" { (width: w, height: h - 1.5 * slant, tilt: calc.asin(slant / (w / 2))) }
  else { (width: w, height: h, fit: 0) }
}

// The points of a box an arrow can take hold of, each with the way it faces, (x, y) with y down the page.
#let _points = (
  "top": (0, -1), "top-right": (1, -1), "right": (1, 0), "bottom-right": (1, 1),
  "bottom": (0, 1), "bottom-left": (-1, 1), "left": (-1, 0), "top-left": (-1, -1),
)

#let _area-radius = 7pt
// Where such a point is on the drawn outline, from the middle of the box: where a line from the middle to that
// side or corner of the box around the shape meets it.
#let _touch(shape, least, size, point) = {
  let ((w, h), slant, (dx, dy)) = (size, _slant(shape, least, size), _points.at(point))
  let (a, b) = (w / 2, h / 2)
  let part = 1       // how much of the way to the edge of that box
  let slide = 0pt
  let diagonal = dx != 0 and dy != 0
  let meets(p, q) = {      // the part at which the line crosses the one through p and q
    let ((x1, y1), (x2, y2)) = (p, q).map(z => z.map(v => v / 1pt))
    (x1 * y2 - x2 * y1) / (dx * a / 1pt * (y2 - y1) - dy * b / 1pt * (x2 - x1))
  }
  if shape in ("circle", "ellipse") { if diagonal { part = calc.sqrt(0.5) } }
  else if shape == "diamond" { if diagonal { part = 0.5 } }
  else if shape in ("rect", "pill", "area") and diagonal {
    let r = if shape == "pill" { calc.min(a, b) } else { calc.min(if shape == "area" { _area-radius } else { 4pt }, a, b) }
    // on the arc round the corner: |t (a, b) - (a - r, b - r)| = r
    let (a, b, r) = (a / 1pt, b / 1pt, r / 1pt)
    let (p, q, c) = (a * a + b * b, a * (a - r) + b * (b - r), calc.pow(a - r, 2) + calc.pow(b - r, 2) - r * r)
    part = (q + calc.sqrt(calc.max(q * q - p * c, 0))) / p
  } else if shape == "io" {
    if dy == 0 { part = 1 - slant / w }
    else if dx * dy > 0 { part = meets((dx * a, -dy * b), (dx * (a - slant), dy * b)) }
  } else if shape == "hex" and diagonal { part = meets((dx * a, 0pt), (dx * (a - slant / 2), dy * b)) }
  else if shape == "house" and dy < 0 and dx != 0 { part = meets((0pt, -b), (dx * a, slant - b)) }
  else if shape == "chevron" {
    if dy < 0 and dx != 0 { part = meets((0pt, -b), (dx * a, slant - b)) } else if dy > 0 and dx == 0 { part = 1 - slant / b }
  } else if shape == "db" and diagonal and slant > 0pt {
    // on the rim: (t a / a)^2 + ((t b - (b - lid)) / lid)^2 = 1
    let (b, l) = (b / 1pt, slant / 1pt)
    let (p, q, c) = (l * l + b * b, b * (b - l), calc.pow(b - l, 2) - l * l)
    part = (q + calc.sqrt(calc.max(q * q - p * c, 0))) / p
  }
  (dx * a * part, dy * b * part)
}

// A piece's own drawing: a function of the label and the colour, or content with the label under it.
#let _drawing(s) = {
  let label = text(fill: theme.ink, [#s.label])
  if type(s.draw) == function { text(fill: theme.ink, (s.draw)(label, dia(s.kind))) }
  else if s.label == "" { s.draw }
  else { box(grid(columns: 1, align: center, row-gutter: 3pt, s.draw, label)) }
}

#let _fl-node(pos, s, name: none) = {
  if s.at("draw", default: none) != none {
    return fl.node(pos, s.at("speck", default: none) + _drawing(s), name: name, shape: "rect", fill: none, stroke: none, inset: 0pt, ..s.outline)
  }
  if s.shape == "text" {
    let words = text(fill: if s.kind == none { theme.ink } else { dia(s.kind) }, if s.wrap == none [#s.label] else { box(width: s.wrap)[#s.label] })
    return fl.node(pos, words, name: name, shape: "rect", fill: none, stroke: none, inset: 3pt, ..s.outline)
  }
  let c = dia(s.kind)
  fl.node(
    pos, text(fill: theme.ink, [#s.label]), name: name, shape: _shapes.at(s.shape),
    fill: tint(c), stroke: 1pt + c, inset: 7pt, corner-radius: 4pt, ..s.outline,
  )
}

#let _edge(e) = {
  if type(e) != array or e.len() < 2 {
    panic("flow: an edge is (\"from\", \"to\", \"label\"), got " + repr(e))
  }
  let spec = (from: e.at(0), to: e.at(1), label: none, leave: "auto", arrive: "auto", heads: "end", line: "solid", colour: none, width: 0.9pt, layer: none)
  let start = "flow: the arrow from \"" + str(spec.from) + "\" to \"" + str(spec.to) + "\": "
  let one-of(key, value, names) = if value in names { value } else {
    panic(start + key + " is one of " + names.map(repr).join(", ") + ", got " + repr(value))
  }
  let words = 0
  for o in e.slice(2) {
    if type(o) != dictionary {      // the label, then the flags
      words += 1
      if words == 1 { spec.label = o }
      else if o == "dashed" { spec.line = "dashed" }
      else if o == "plain" { spec.heads = "none" }
      else if o == "both" and spec.heads != "none" { spec.heads = "both" }
      continue
    }
    for (k, v) in o {      // a key that is not known here is let through, as a node's is
      if k == "from" { spec.leave = one-of(k, v, _points.keys() + ("auto",)) }
      else if k == "to" { spec.arrive = one-of(k, v, _points.keys() + ("auto",)) }
      else if k == "layer" { spec.layer = v }
      else if k == "heads" { spec.heads = one-of(k, v, ("end", "start", "both", "none")) }
      else if k == "line" { spec.line = one-of(k, v, ("solid", "dashed", "dotted")) }
      else if k == "colour" { spec.colour = if type(v) == int { v } else { panic(start + "colour is a number 1 to 6, got " + repr(v)) } }
      else if k == "width" {
        spec.width = if type(v) == length { calc.round(v.to-absolute() / 1pt, digits: 2) * 1pt } else { panic(start + "width is a length, like 1.5pt, got " + repr(v)) }
        if not (spec.width >= 0.1pt and spec.width <= 10pt) { panic(start + "width must be between 0.1pt and 10pt, got " + repr(v)) }
      }
    }
  }
  spec
}

// Rank = longest path along edges that point forward in the node list; an edge back to an earlier
// node is a loop-back and only drawn.
#let _ranks(n, fwd) = {
  let rank = (0,) * n
  for v in range(n) {
    for p in fwd { if p.at(1) == v { rank.at(v) = calc.max(rank.at(v), rank.at(p.at(0)) + 1) } }
  }
  rank
}

// Centres for nodes that want to sit at `want` but are `ext` wide and need `gap` between neighbours:
// the order is kept and the total displacement is least (pool adjacent violators).
#let _spread(want, ext, gap) = {
  let k = want.len()
  let order = range(k).sorted(key: i => (want.at(i), i))
  let off = (0pt,)
  for j in range(1, k) { off.push(off.at(j - 1) + (ext.at(order.at(j - 1)) + ext.at(order.at(j))) / 2 + gap) }
  let blocks = ()
  for (j, i) in order.enumerate() {
    blocks.push((want.at(i) - off.at(j), 1))
    while blocks.len() > 1 and blocks.at(-2).at(0) / blocks.at(-2).at(1) > blocks.at(-1).at(0) / blocks.at(-1).at(1) {
      let top = blocks.pop()
      let below = blocks.pop()
      blocks.push((below.at(0) + top.at(0), below.at(1) + top.at(1)))
    }
  }
  let centres = (0pt,) * k
  let j = 0
  for b in blocks {
    for _ in range(b.at(1)) {
      centres.at(order.at(j)) = b.at(0) / b.at(1) + off.at(j)
      j += 1
    }
  }
  centres
}

// Does the segment p to q (each (u, m)) pass through the interior of box (u0, u1, m0, m1)? (Liang-Barsky)
#let _passes(p, q, box) = {
  let (t0, t1) = (0.0, 1.0)
  for i in (0, 1) {
    let (lo, hi) = (box.at(2 * i), box.at(2 * i + 1))
    let (a, d) = (p.at(i) / 1pt, (q.at(i) - p.at(i)) / 1pt)
    if d == 0 {
      if a <= lo / 1pt or a >= hi / 1pt { return false }
    } else {
      let (x, y) = ((lo / 1pt - a) / d, (hi / 1pt - a) / d)
      t0 = calc.max(t0, calc.min(x, y))
      t1 = calc.min(t1, calc.max(x, y))
    }
  }
  t0 < t1
}

// --- areas and layers --------------------------------------------------------
#let _area-side = 14pt      // between a frame and what is in it; over the top, the title has the room

#let _layers(value) = {
  if type(value) != array { panic("flow: layers is a list of names, and one name needs a comma after it") }
  let layers = value.map(entry => {
    let (name, options) = if type(entry) == str { (entry, (:)) }
      else if type(entry) == array and entry.len() == 2 and type(entry.first()) == str and type(entry.last()) == dictionary { entry }
      else { panic("flow: a layer is \"Name\" or (\"Name\", (hidden: true, locked: true)), got " + repr(entry)) }
    let flag(key) = {
      let value = options.at(key, default: false)
      if type(value) != bool { panic("flow: layer \"" + name + "\": " + key + " is true or false, got " + repr(value)) }
      value
    }
    (name: name, hidden: flag("hidden"), locked: flag("locked"))
  })
  let names = layers.map(l => l.name)
  for (i, name) in names.enumerate() { if names.position(other => other == name) != i { panic("flow: two layers are called \"" + name + "\"") } }
  layers
}

// Which layer a thing is in, counted from the back. A chart without layers has one, whatever its things say.
#let _layer-of(layers, name, whose) = {
  if layers.len() == 0 or name == none { return 0 }
  let found = layers.position(l => l.name == name)
  if found == none { panic("flow: " + whose + ": there is no layer " + repr(name) + ". Layers: " + layers.map(l => l.name).join(", ")) }
  found
}

#let _area(entry) = {
  if type(entry) != array or entry.len() < 3 or type(entry.first()) != str {
    panic("flow: an area is (\"id\", \"Title\", (\"what\", \"it holds\"), ..options), got " + repr(entry))
  }
  let (id, title, holds) = entry.slice(0, 3)
  let whose = "area \"" + id + "\""
  if type(holds) != array or holds.any(h => type(h) != str) {
    panic("flow: " + whose + ": what it holds is a list of ids, and one id needs a comma after it, got " + repr(holds))
  }
  let spec = (id: id, title: title, holds: holds, colour: none, line: "solid", at: none, size: none, layer: none, kind: none, filled: true)
  for o in entry.slice(3) {
    if type(o) != dictionary { panic("flow: " + whose + ": its options are a dictionary, like (colour: 2), got " + repr(o)) }
    for (k, v) in o {      // a key that is not known here is let through, as a node's is
      if k == "colour" { spec.colour = if type(v) == int { v } else { panic("flow: " + whose + ": colour is a number 1 to 6, got " + repr(v)) } }
      else if k == "fill" { spec.filled = if v == none { false } else { panic("flow: " + whose + ": fill is none, for a frame with no background; its colour is `colour`. Got " + repr(v)) } }
      else if k in ("at", "size", "layer") or k == "kind" and type(v) == str { spec.insert(k, v) }
    }
  }
  if spec.at != none { spec.at = _pair(whose, "at", spec.at, -5000pt, 5000pt) }
  if spec.size != none { spec.size = _pair(whose, "size", spec.size, 0pt, 2000pt) }
  spec
}

// The area each node and area is in, by its id. Nothing is guessed: only what an area names is in it.
#let _holders(areas, nodes) = {
  let ids = areas.map(a => a.id)
  for (j, id) in ids.enumerate() {
    if ids.position(other => other == id) != j { panic("flow: two areas are called \"" + id + "\"") }
    if id in nodes { panic("flow: \"" + id + "\" is both a node and an area") }
  }
  let holder = (:)
  for (j, area) in areas.enumerate() {
    for id in area.holds {
      if id not in nodes and id not in ids { panic("flow: area \"" + area.id + "\" holds \"" + id + "\", which is neither a node nor an area") }
      if id in holder {
        if holder.at(id) == j { panic("flow: area \"" + area.id + "\" names \"" + id + "\" twice") }
        panic("flow: \"" + id + "\" is in two areas, \"" + ids.at(holder.at(id)) + "\" and \"" + area.id + "\"")
      }
      holder.insert(id, j)
    }
  }
  for id in ids {
    let path = (id,)
    while path.last() in holder {
      let up = ids.at(holder.at(path.last()))
      if up in path { panic("flow: areas hold each other in a circle: " + (path.slice(path.position(p => p == up)) + (up,)).map(p => "\"" + p + "\"").join(" is in ")) }
      path.push(up)
    }
  }
  holder
}

// The areas inside `up` (none: all of them), each before what it holds, those side by side as the source has them.
#let _outer-first(areas, holder, up) = {
  let out = ()
  for (j, area) in areas.enumerate() {
    if holder.at(area.id, default: none) == up { out += (j,) + _outer-first(areas, holder, j) }
  }
  out
}

// Room for things side by side, across the flow. Each wants its middle at `want`, reaches `below` and `above` from
// there, and has to stay clear of those whose `ranks` it shares; their order is kept. With `holes`, a function that
// says whether something that is not one of them lies between two, they close up over it and stay where they were
// on the whole. Without, each moves as little as it can, to either side.
#let _apart(items, gap, holes: none) = {
  let order = range(items.len()).sorted(key: i => (items.at(i).want, i))
  let shares(i, j) = items.at(i).ranks.first() <= items.at(j).ranks.last() and items.at(j).ranks.first() <= items.at(i).ranks.last()
  let clear(i, j) = items.at(i).above + gap + items.at(j).below
  let want = items.map(t => t.want)
  let up = want
  for (at, j) in order.enumerate() {
    let before = order.slice(0, at).filter(i => shares(i, j))
    if before.len() == 0 { continue }
    let least = calc.max(..before.map(i => up.at(i) + clear(i, j)))
    let close = holes != none and holes(items.at(before.last()), items.at(j))
    up.at(j) = if close { least } else { calc.max(want.at(j), least) }
  }
  if holes != none {
    let back = (want.sum(default: 0pt) - up.sum(default: 0pt)) / calc.max(items.len(), 1)
    return up.map(x => x + back)
  }
  let down = want
  let turned = order.rev()
  for (at, i) in turned.enumerate() {
    let after = turned.slice(0, at).filter(j => shares(i, j))
    if after.len() > 0 { down.at(i) = calc.min(want.at(i), ..after.map(j => down.at(j) - clear(i, j))) }
  }
  range(items.len()).map(i => (up.at(i) + down.at(i)) / 2)
}

#let _area-paint(spec) = if spec.colour == none { theme.ink-soft } else { dia(spec.colour) }
// How much of its colour the background has: enough to tell it from the page on a dark theme as on a light one, and two that
// stand side by side apart. One with no colour said is quieter
#let _area-tint(spec) = if spec.colour == none { 15% } else { 22% }
// see-through, so that areas inside one another show how deep they are and nothing under a later layer's is lost
#let _area-box(spec, width, height, body, radius: _area-radius) = {
  let paint = _area-paint(spec)
  box(width: width, height: height, radius: radius, fill: if spec.at("filled", default: true) { paint.transparentize(100% - _area-tint(spec)) },
    stroke: (paint: paint.transparentize(20%), thickness: 0.7pt, dash: spec.line), body)
}
#let _area-title(spec, title) = text(size: 8pt, weight: "semibold", fill: _area-paint(spec), [#title])

// --- kits --------------------------------------------------------------------
// A kit is a set of ready-made boxes and arrows that a chart names: flow(kit: "Architecture", ...). Its file is one
// call of kit() with plain data, which draws the kit as a sheet of its own and carries the data for flow() to read.
#let _line-styles = ("solid", "dashed", "dotted")
#let _head-styles = ("end", "start", "both", "none")

#let _entries(kit, key, value) = {
  if type(value) != array { panic("kit \"" + kit + "\": " + key + " is a list; one " + key.slice(0, -1) + " needs a comma after it") }
  let seen = ()
  for entry in value {
    if type(entry) != dictionary or type(entry.at("id", default: none)) != str or entry.id == "" {
      panic("kit \"" + kit + "\": each of the " + key + " is (id: \"...\", ...), got " + repr(entry))
    }
    if entry.id in seen { panic("kit \"" + kit + "\": two " + key + " are called \"" + entry.id + "\"") }
    seen.push(entry.id)
  }
  value
}

#let _words(start, entry, key, otherwise) = {
  let value = entry.at(key, default: otherwise)
  if value != none and type(value) != str { panic(start + key + " is text in quotes, got " + repr(value)) }
  value
}
#let _colour(start, entry) = {
  let value = entry.at("colour", default: none)
  if value != none and type(value) != int { panic(start + "colour is a number 1 to 6, got " + repr(value)) }
  value
}

#let _piece(kit, entry) = {
  let start = "kit \"" + kit + "\": piece \"" + entry.id + "\": "
  let shape = entry.at("shape", default: "rect")
  let shapes = _shapes.keys().filter(k => k != "text")
  if shape not in shapes { panic(start + "shape is one of " + shapes.join(", ") + ", got " + repr(shape)) }
  let size = entry.at("size", default: none)
  // its range is checked where a node takes it (_pair), which needs a context this has not
  if size != none and (type(size) != array or size.len() != 2 or size.any(v => type(v) != length)) {
    panic(start + "size is two lengths, like (90pt, 34pt), got " + repr(size))
  }
  let draw = entry.at("draw", default: none)
  if draw != none and type(draw) not in (function, content) { panic(start + "draw is content or a function (label, colour) => content") }
  let name = _words(start, entry, "name", entry.id)
  (id: entry.id, name: name, meaning: _words(start, entry, "meaning", name), group: _words(start, entry, "group", none),
    shape: shape, colour: _colour(start, entry), size: size, draw: draw)
}

#let _arrow(kit, entry) = {
  let start = "kit \"" + kit + "\": arrow \"" + entry.id + "\": "
  let one-of(key, names) = {
    let value = entry.at(key, default: names.first())
    if value not in names { panic(start + key + " is one of " + names.map(repr).join(", ") + ", got " + repr(value)) }
    value
  }
  let width = entry.at("width", default: none)
  if width != none and type(width) != length { panic(start + "width is a length, like 1.5pt, got " + repr(width)) }
  let name = _words(start, entry, "name", entry.id)
  (id: entry.id, name: name, meaning: _words(start, entry, "meaning", name), line: one-of("line", _line-styles),
    heads: one-of("heads", _head-styles), colour: _colour(start, entry), width: width)
}

#let _area-kind(kit, entry) = {
  let start = "kit \"" + kit + "\": area \"" + entry.id + "\": "
  let line = entry.at("line", default: "solid")
  if line not in _line-styles { panic(start + "line is one of " + _line-styles.map(repr).join(", ") + ", got " + repr(line)) }
  let name = _words(start, entry, "name", entry.id)
  (id: entry.id, name: name, meaning: _words(start, entry, "meaning", name), line: line, colour: _colour(start, entry))
}

// a piece drawn small, for the kit's sheet and the key of a chart
#let _swatch(piece) = {
  let colour = if piece.colour == none { _shape-kind.at(piece.shape, default: 1) } else { piece.colour }
  let s = (label: "", shape: piece.shape, kind: colour, draw: piece.draw, wrap: none, outline: (:))
  if piece.draw != none {
    context {
      let drawn = _drawing(s)
      let size = measure(drawn)
      let by = calc.min(1, 22pt / calc.max(size.width, 0.1pt), 17pt / calc.max(size.height, 0.1pt))
      scale(by * 100%, reflow: true, drawn)
    }
  } else {
    let size = (circle: (14pt, 14pt), diamond: (22pt, 15pt), db: (18pt, 17pt)).at(piece.shape, default: (20pt, 13pt))
    s.outline = _outline(piece.shape, (0pt, 0pt), size)
    _diagram(_fl-node((0, 0), s))
  }
}

#let _arrow-swatch(arrow) = {
  let paint = if arrow.colour == none { theme.ink-soft } else { dia(arrow.colour) }
  let width = if arrow.width == none { 0.9pt } else { arrow.width }
  let head(back) = polygon(fill: paint, stroke: none, ..if back { ((5pt, 0pt), (0pt, 2.5pt), (5pt, 5pt)) } else { ((0pt, 0pt), (5pt, 2.5pt), (0pt, 5pt)) })
  box(width: 22pt, height: 7pt, {
    place(left + horizon, line(length: 22pt, stroke: (paint: paint, thickness: width, dash: arrow.line)))
    if arrow.heads in ("end", "both") { place(right + horizon, head(false)) }
    if arrow.heads in ("start", "both") { place(left + horizon, head(true)) }
  })
}

#let _area-kind-swatch(kind) = _area-box(kind, 22pt, 15pt, none, radius: 3pt)

// the kit on its own: what there is to choose from
#let _sheet(kit) = {
  let row(mark, name, meaning) = (align(center + horizon, mark), align(horizon, strong(name)),
    align(horizon, text(fill: theme.ink-soft, if meaning != name { meaning })))
  text(fill: theme.heading, weight: "bold", size: 12pt, kit.name)
  v(2pt)
  grid(columns: (28pt, auto, auto), column-gutter: 9pt, row-gutter: 8pt,
    ..kit.pieces.map(p => row(_swatch(p), p.name, p.meaning)).flatten(),
    ..kit.areas.map(a => row(_area-kind-swatch(a), a.name, a.meaning)).flatten(),
    ..kit.arrows.map(a => row(_arrow-swatch(a), a.name, a.meaning)).flatten(),
  )
}

// lengths as numbers of points, for the page; none where only the drawing would know (em)
#let _points-of(value) = {
  if type(value) == array { let all = value.map(_points-of); if none in all { none } else { all } }
  else if value != none and value.em == 0 { value.abs / 1pt }
}

/// A kit of flowchart pieces, arrow kinds and area kinds. pieces: (id:, name:, shape:, colour:, size:, group:, meaning:, draw:),
/// all but the id optional. arrows: (id:, name:, meaning:, line:, heads:, colour:, width:), likewise, and so
/// areas: (id:, name:, meaning:, line:, colour:).
#let kit(name: none, pieces: (), arrows: (), areas: ()) = {
  if type(name) != str or name == "" { panic("kit: name is the kit's name in quotes") }
  let data = (name: name, pieces: _entries(name, "pieces", pieces).map(p => _piece(name, p)),
    arrows: _entries(name, "arrows", arrows).map(a => _arrow(name, a)), areas: _entries(name, "areas", areas).map(a => _area-kind(name, a)))
  // the first is what flow() reads; the second is the same without its drawings, for the page to list
  [#metadata((vessel-kit: data))]
  [#metadata((name: name, pieces: data.pieces.map(p => (id: p.id, name: p.name, meaning: p.meaning, group: p.group, shape: p.shape,
    colour: p.colour, size: _points-of(p.size), drawn: p.draw != none)), arrows: data.arrows.map(a => (id: a.id, name: a.name, meaning: a.meaning, line: a.line,
    heads: a.heads, colour: a.colour, width: _points-of(a.width))), areas: data.areas)) <vessel-kit>]
  _sheet(data)
}

// The key under a chart: the pieces and arrow kinds it uses and no others, in the kit's order, as wide as the chart
// but never too narrow to read.
#let _key(kit, pieces, areas, arrows, width) = {
  // every mark in a slot of one height, so the words of a line stand level whatever their mark is
  let entry(mark, meaning) = box(inset: (right: 12pt), grid(columns: (auto, auto), column-gutter: 4pt, rows: 18pt, align: horizon,
    mark, text(size: 9pt, fill: theme.ink, meaning)))
  let of(list, used, swatch) = list.filter(e => e.id in used).map(e => entry(swatch(e), e.meaning))
  let shown = of(kit.pieces, pieces, _swatch) + of(kit.areas, areas, _area-kind-swatch) + of(kit.arrows, arrows, _arrow-swatch)
  if shown.len() == 0 { return none }
  block(width: calc.max(width, 240pt), inset: (top: 7pt), stroke: (top: 0.5pt + theme.line), {
    set par(leading: 0.35em)
    shown.join([ ])
  })
}

// the data a kit's file carries, wherever in it the call stands
#let _kit-data(c) = {
  if type(c) != content { none }
  else if c.func() == metadata and type(c.value) == dictionary and "vessel-kit" in c.value { c.value.vessel-kit }
  else if c.has("children") { c.children.map(_kit-data).find(found => found != none) }
  else if c.has("child") { _kit-data(c.child) }
  else if c.has("body") { _kit-data(c.body) }
  else { none }
}

// The kit a chart names, out of those the server (or an exported file) put at hand.
#let _kit-named(name, kits, known) = {
  if type(name) != str { panic("flow: kit is a kit's name in quotes, got " + repr(name)) }
  if name not in kits {
    // a kit that is there and was not put at hand: its name was not written where the server could read it
    if name in known or known.len() == 0 { panic("flow: write the kit's name in the call, as kit: \"" + name + "\"") }
    panic("flow: there is no kit \"" + name + "\". Kits: " + known.join(", "))
  }
  let found = _kit-data(kits.at(name))
  if found == none { panic("flow: the kit \"" + name + "\" has no #kit(...) call") }
  found
}

// The string `kind` of a node's or an edge's dictionary, or none. A number there is a node's colour.
#let _kind-of(entry) = {
  if type(entry) != array { return none }
  entry.filter(o => type(o) == dictionary and type(o.at("kind", default: none)) == str).map(o => o.kind).at(-1, default: none)
}

#let _known(kit, key, id, what) = {
  let found = kit.at(key).find(entry => entry.id == id)
  if found == none {
    panic(what + "the kit \"" + kit.name + "\" has no " + key.slice(0, -1) + " \"" + id + "\". It has: " + kit.at(key).map(entry => entry.id).join(", "))
  }
  found
}

// A node of a chart with a kit: the piece's options go before the node's own, so what the node says wins.
#let _kit-node(n, kit) = {
  let id = _kind-of(n)
  if kit == none or id == none or n.len() < 2 { return _node(n) }
  let piece = _known(kit, "pieces", id, "flow: node \"" + str(n.at(0)) + "\": ")
  let said = n.slice(2)
  let own-shape = said.any(o => type(o) == str and o in _shapes or type(o) == dictionary and "shape" in o)
  let given = (piece.shape,) + if piece.colour != none { (piece.colour,) } + if piece.size != none { ((size: piece.size),) }
  let s = _node(n.slice(0, 2) + given + said) + (piece: id, draw: if own-shape { none } else { piece.draw })
  if s.draw != none { s.shape = "rect" }      // what arrows and a size take it for
  s
}

#let _kit-edge(e, kit) = {
  let id = _kind-of(e)
  if kit == none or id == none or e.len() < 2 { return _edge(e) }
  let arrow = _known(kit, "arrows", id, "flow: the arrow from \"" + str(e.at(0)) + "\" to \"" + str(e.at(1)) + "\": ")
  let look = (line: arrow.line, heads: arrow.heads)
  if arrow.colour != none { look.insert("colour", arrow.colour) }
  if arrow.width != none { look.insert("width", arrow.width) }
  if "both" in e and arrow.heads == "none" { let _ = look.remove("heads") }      // the flag is the edge's own word
  _edge(e.slice(0, 2) + (look,) + e.slice(2)) + (arrow: id)
}

// An area of a chart with a kit: what it says itself wins over its kind.
#let _kit-area(area, kit) = {
  if kit == none or area.kind == none { return area + (kind: none) }
  let kind = _known(kit, "areas", area.kind, "flow: area \"" + area.id + "\": ")
  area + (line: kind.line, colour: if area.colour == none { kind.colour } else { area.colour })
}

/// A flowchart. nodes: ("id", "Label", ..options) with options a shape name ("pill", "diamond",
/// "circle", "db", "io", "hex", ...) and/or a colour 1 to 6. edges: ("from", "to", "label", ..flags)
/// with flags "dashed", "plain" (no arrowhead) or "both". Without edges the nodes are chained in order;
/// edges: none draws no arrows. A node may also have a dictionary with the place of its centre and the least
/// size of its box, (at: (120pt, 40pt), size: (90pt, 34pt)), either on its own, and an edge one with where it
/// leaves and arrives and how it looks, (from: "right", to: "top", heads: "both", line: "dotted", colour: 3, width: 1.5pt).
/// dir: "right" (default), "down", "left" or "up". gap: space between nodes, a length or (x, y).
/// The layout works from the nodes' and labels' measured sizes: a gap between ranks grows to hold the
/// labels on the edges across it, siblings are spaced by their real size, and an edge that would cross a
/// node is routed around it. check: true makes a node or label that overlaps another an error.
/// kit: a kit's name; a node or edge with (kind: "id") in its dictionary then looks as that piece or arrow of it.
/// key: true draws under the chart what its pieces and arrow kinds mean, those it uses only.
/// areas: titled frames behind the boxes, ("id", "Title", ("node or area id", ..), ..options), with options a dictionary
/// (colour:, at:, size:, layer:, kind:). One holds what it names and nothing else, and is drawn round it unless it has a
/// frame of its own. An edge may name an area as it names a node. layers: back to front, "Name" or ("Name",
/// (hidden: true, locked: true)); a node, edge or area says its own with (layer: "Name"), else it is in the first.
/// kits and known are filled in by whoever compiles the chart: each kit's file, and the names there are.
#let flow(nodes, edges: (), dir: "right", gap: auto, check: false, kit: none, key: false, areas: (), layers: (), kits: (:), known: ()) = context {
  if dir not in ("right", "down", "left", "up") {
    panic("flow: dir is \"right\", \"down\", \"left\" or \"up\", got " + repr(dir))
  }
  if key not in (true, false) { panic("flow: key is true or false, got " + repr(key)) }
  if key and kit == none { panic("flow: a key needs a kit, as kit: \"Architecture\"") }
  let chosen = if kit != none { _kit-named(kit, kits, known) }
  let legend = key
  let nodes = nodes.map(n => _kit-node(n, chosen))
  let edges = if edges == none { () } else if edges.len() == 0 {
    let boxed = nodes.filter(s => s.shape != "text")      // words beside a chart are not a step of it
    range(1, boxed.len()).map(i => (boxed.at(i - 1).id, boxed.at(i).id))
  } else { edges }.map(e => _kit-edge(e, chosen))
  let layers = _layers(layers)
  if type(areas) != array or areas.len() > 0 and type(areas.first()) == str { panic("flow: areas is a list, and one area needs a comma after it") }
  let areas = areas.map(a => _kit-area(_area(a), chosen))
  let holder = _holders(areas, nodes.map(s => str(s.id)))
  let na = areas.len()
  // an area that holds nothing stands in the layout as a box does, after all the boxes
  let hollow = range(na).filter(j => areas.at(j).holds.len() == 0)
  let nodes = nodes + hollow.map(j => (id: areas.at(j).id, label: "", shape: "rect", kind: 1, at: areas.at(j).at, size: none,
    layer: none, outline: (:), wrap: none, hollow: j))
  let n = nodes.len()
  let real = range(n - hollow.len())      // the boxes proper
  let placeholder(words) = box(inset: (x: 30pt, y: 22pt), radius: 4pt, stroke: (paint: theme.ink-soft, thickness: 0.6pt, dash: "dashed"), {
    if _parts { place(center + horizon, _mark(_mark-of.origin, 1pt, 1pt)) }
    text(size: 9pt, fill: theme.ink-soft, words)
  })
  if n == 0 and na == 0 { return placeholder[An empty chart] }
  // hidden things are laid out like the rest, so that hiding a layer moves no box, and are only not drawn
  let node-layer = real.map(i => _layer-of(layers, nodes.at(i).layer, "node \"" + str(nodes.at(i).id) + "\""))
  let area-layer = areas.map(a => _layer-of(layers, a.layer, "area \"" + a.id + "\""))
  let edge-layer = edges.map(e => _layer-of(layers, e.layer, "the arrow from \"" + str(e.from) + "\" to \"" + str(e.to) + "\""))
  let hidden(layer) = layers.len() > 0 and layers.at(layer).hidden
  let seen = real.filter(i => not hidden(node-layer.at(i)))
  let seen-areas = range(na).filter(j => not hidden(area-layer.at(j)))
  if seen.len() == 0 and seen-areas.len() == 0 { return placeholder[Everything is on a hidden layer] }
  let across = dir in ("right", "left")
  let (gx, gy) = if gap == auto { if across { (34pt, 18pt) } else { (18pt, 28pt) } } else if type(gap) == array { gap } else { (gap, gap) }
  let (gap-m, gap-u) = if across { (gx, gy) } else { (gy, gx) }   // along the flow, and across it
  let pad = 5pt         // clearance round a label
  let sep = 3pt         // a label's distance from its edge
  let lane = 11pt       // how far into a gap a routed edge runs along it

  // An arrow's end is a box's number, or n + j for area j
  let index = (:)
  for i in real { index.insert(str(nodes.at(i).id), i) }
  for (j, a) in areas.enumerate() { index.insert(a.id, n + j) }
  let at(id) = {
    let i = index.at(str(id), default: none)
    if i == none {
      panic("flow: an edge names \"" + str(id) + "\", which is not a node. Nodes: " + real.map(i => str(nodes.at(i).id)).join(", ")
        + if na > 0 { ". Areas: " + areas.map(a => a.id).join(", ") })
    }
    i
  }
  let pairs = edges.map(e => (at(e.from), at(e.to)))
  // what an area holds, in boxes of the layout; an end of an arrow is its box, or those of its area
  let order = _outer-first(areas, holder, none)
  let within = ((),) * na
  for j in order.rev() {
    within.at(j) = if j in hollow { (real.len() + hollow.position(h => h == j),) } else {
      areas.at(j).holds.map(id => if index.at(id) < n { (index.at(id),) } else { within.at(index.at(id) - n) }).flatten()
    }
  }
  let leaves(v) = if v < n { (v,) } else { within.at(v - n) }
  // ranks follow the list: an arrow is forward when its start is listed first, an area where its first box is
  let fwd = if na == 0 { pairs.filter(p => p.at(0) < p.at(1)) } else {
    pairs.filter(((a, b)) => calc.min(..leaves(a)) < calc.min(..leaves(b)))
      .map(((a, b)) => leaves(a).map(x => leaves(b).filter(y => x < y).map(y => (x, y)))).flatten().chunks(2)
  }
  // words or an empty area placed by hand with no arrow to them are no part of the layout
  let aside = range(n).filter(i => (nodes.at(i).shape == "text" and pairs.all(p => i not in p)
    or "hollow" in nodes.at(i) and pairs.all(p => n + nodes.at(i).hollow not in p)) and nodes.at(i).at != none)
  let rank = _ranks(n, fwd).enumerate().map(((i, r)) => if i in aside { -1 } else { r })
  let nr = calc.max(0, ..rank) + 1

  // measured sizes, along the flow (m) and across it (u)
  for (i, s) in nodes.enumerate() {      // words with a size are set to that width, or to their longest word's
    if s.shape == "text" and s.size != none {
      let longest = if type(s.label) == str { calc.max(0pt, ..s.label.split().map(w => measure(text(w)).width)) } else { 20pt }
      nodes.at(i).wrap = calc.max(s.size.at(0) - 6pt, longest + 0.01pt)
    }
  }
  let sizes = ()
  let known = (:)      // nodes alike in shape and text are measured once
  let titles = areas.map(a => measure(_area-title(a, a.title)))
  let titled = titles.map(t => t.height + 14pt)      // the room over what is in an area
  for s in nodes {
    if "hollow" in s {
      let (j, title) = (s.hollow, titles.at(s.hollow))
      let size = if areas.at(j).size == none { (0pt, 0pt) } else { areas.at(j).size }
      sizes.push((width: calc.max(96pt, title.width + 2 * _area-side, size.at(0)), height: calc.max(56pt, titled.at(j) + _area-side + 14pt, size.at(1))))
      continue
    }
    let key = s.shape + "|" + repr(s.label) + if s.wrap != none { repr(s.wrap) } + if s.at("draw", default: none) != none { "|" + s.piece + str(s.kind) }
    if key not in known { known.insert(key, measure(_diagram(_fl-node((0, 0), s)))) }
    sizes.push(known.at(key))
  }
  // a box with a size is that large, or as large as its text needs; one with a place as well is laid out as
  // though it had neither, so that giving it a place moves no other box
  let least = sizes.map(z => (z.width, z.height))
  let drawn = least
  for (i, s) in nodes.enumerate() {
    if s.size == none { continue }
    let (w, h) = (calc.max(s.size.at(0), least.at(i).at(0)), calc.max(s.size.at(1), least.at(i).at(1)))
    if s.shape == "circle" { (w, h) = (calc.max(w, h),) * 2 }
    drawn.at(i) = (w, h)
    nodes.at(i).outline = _outline(s.shape, least.at(i), (w, h))
    if s.shape == "text" and type(s.label) == str { least.at(i).at(0) = calc.max(0pt, ..s.label.split().map(w => measure(text(w)).width)) + 6.01pt }
    if s.at == none { sizes.at(i) = (width: w, height: h) }
  }
  let em = sizes.map(z => (if across { z.width } else { z.height }) + 1pt)
  let eu = sizes.map(z => (if across { z.height } else { z.width }) + 1pt)
  let words = edges.map(e => if e.label == none or e.label == "" { none } else { text(size: 8pt, fill: theme.ink-soft, [#e.label]) })
  let lsize = words.map(w => if w == none { none } else {
    let z = measure(w)
    (m: if across { z.width } else { z.height }, u: if across { z.height } else { z.width })
  })

  // how each edge runs: "loop" (same rank), "next" (one rank on), "back" (one rank back), "far" (skips
  // ranks forward) or "wrap" (skips ranks backward)
  let kind = pairs.map(p => {
    if p.at(0) >= n or p.at(1) >= n { return "area" }      // it goes by where the frames are
    let d = rank.at(p.at(1)) - rank.at(p.at(0))
    if d == 0 { "loop" } else if d == 1 { "next" } else if d == -1 { "back" } else if d > 1 { "far" } else { "wrap" }
  })

  // positions across the flow: a node wants the mean of its parents, a fan of children is spread
  // about its parent, then each rank is spread out by the nodes' real widths
  let incoming = range(n).map(v => {
    let w = edges.enumerate().filter(((k, e)) => pairs.at(k).at(1) == v and lsize.at(k) != none and kind.at(k) == "next").map(((k, e)) => lsize.at(k).u + 2 * pad)
    if w.len() == 0 { 0pt } else { calc.max(..w) }
  })
  let wide = range(n).map(v => calc.max(eu.at(v), incoming.at(v)))
  let u = (0pt,) * n
  for r in range(nr) {
    let members = range(n).filter(v => rank.at(v) == r)
    let want = members.map(v => {
      let parents = fwd.filter(p => p.at(1) == v).map(p => p.at(0))
      if parents.len() == 0 { return 0pt }
      let guesses = parents.map(p => {
        let kids = fwd.filter(q => q.at(0) == p and rank.at(q.at(1)) == rank.at(p) + 1).map(q => q.at(1))
        let place = kids.position(k => k == v)
        if place == none { return u.at(p) }
        let pitch = kids.map(k => wide.at(k)).sum() / kids.len() + gap-u
        u.at(p) + (place - (kids.len() - 1) / 2) * pitch
      })
      guesses.sum() / guesses.len()
    })
    let got = _spread(want, members.map(v => wide.at(v)), gap-u)
    for (j, v) in members.enumerate() { u.at(v) = got.at(j) }
  }

  // the room round what an area holds: below and above it across the flow, before and after it along the flow
  let room(j) = {
    let (top, side) = (titled.at(j), _area-side)
    if across { (top, side, side, side) } else if dir == "down" { (side, side, top, side) } else { (side, side, side, top) }
  }
  // text placed by hand is out of the layout, and so is an area that holds nothing else
  let laid = within.map(boxes => boxes.filter(i => i not in aside))
  let ranks-of = laid.map(boxes => if boxes.len() == 0 { (-1, -1) } else { (calc.min(..boxes.map(i => rank.at(i))), calc.max(..boxes.map(i => rank.at(i)))) })
  // An area across the flow, from where its boxes are at `u`: (from, to)
  let band(j, u, bands) = {
    if j in hollow { let i = within.at(j).first(); return (u.at(i) - eu.at(i) / 2, u.at(i) + eu.at(i) / 2) }
    let held = areas.at(j).holds.map(id => index.at(id)).filter(v => if v < n { v not in aside } else { laid.at(v - n).len() > 0 })
      .map(v => if v < n { (u.at(v) - wide.at(v) / 2, u.at(v) + wide.at(v) / 2) } else { bands.at(v - n) })
    let (below, above, ..) = room(j)
    let (from, to) = (calc.min(..held.map(h => h.first())) - below, calc.max(..held.map(h => h.last())) + above)
    (from, if across { to } else { calc.max(to, from + titles.at(j).width + 2 * _area-side) })
  }
  // What one area (none: the chart) holds, as things to set side by side
  let members(up, u, bands) = {
    let out = ()
    for i in real {
      if i not in aside and holder.at(str(nodes.at(i).id), default: none) == up {
        out.push((want: u.at(i), below: wide.at(i) / 2, above: wide.at(i) / 2, ranks: (rank.at(i),), boxes: (i,)))
      }
    }
    for j in range(na) {
      if holder.at(areas.at(j).id, default: none) == up and laid.at(j).len() > 0 {
        let (from, to) = bands.at(j)
        out.push((want: (from + to) / 2, below: (to - from) / 2, above: (to - from) / 2, ranks: ranks-of.at(j), boxes: laid.at(j)))
      }
    }
    out
  }
  // An area's boxes are brought together, the innermost first, and then whole areas and the boxes in none are set
  // clear of one another. Those outside follow what they hang from, which is why this goes twice.
  let bands = ((0pt, 0pt),) * na
  if na > 0 {
    let natural = u
    for j in order.rev() {
      if laid.at(j).len() == 0 { continue }
      if j not in hollow {
        let held = members(j, u, bands)
        let others = real.filter(i => i not in aside and i not in within.at(j))
        let holes(p, q) = others.any(i => natural.at(i) > p.want and natural.at(i) < q.want
          and rank.at(i) >= q.ranks.first() and rank.at(i) <= q.ranks.last())
        let got = _apart(held, gap-u, holes: holes)
        for (at, thing) in held.enumerate() {
          for i in thing.boxes { u.at(i) += got.at(at) - thing.want }
        }
        // the areas inside have gone with their boxes
        for k in order.rev() { if k != j and laid.at(k).len() > 0 and laid.at(k).all(i => i in laid.at(j)) { bands.at(k) = band(k, u, bands) } }
      }
      bands.at(j) = band(j, u, bands)
    }
    let gathered = u
    let top = members(none, gathered, bands)
    for _ in range(2) {
      let want = top.map(thing => {
        let pulls = fwd.filter(((a, b)) => b in thing.boxes and a not in thing.boxes).map(((a, b)) => u.at(a) - natural.at(a))
        thing.want + if pulls.len() > 0 { pulls.sum() / pulls.len() } else { 0pt }
      })
      let got = _apart(top.zip(want).map(((thing, want)) => thing + (want: want)), gap-u)
      for (at, thing) in top.enumerate() { for i in thing.boxes { u.at(i) = gathered.at(i) + got.at(at) - thing.want } }
    }
    for j in order.rev() { if laid.at(j).len() > 0 { bands.at(j) = band(j, u, bands) } }
  }
  // the frames that stand in each gap, over the boxes of the rank before it and of the one after
  let lead = (0pt,) * na
  let trail = (0pt,) * na
  for j in order.rev() {
    if j in hollow or laid.at(j).len() == 0 { continue }
    let inner(list, end) = areas.at(j).holds.map(id => index.at(id) - n).filter(k => k >= 0 and ranks-of.at(k).at(end) == ranks-of.at(j).at(end)).map(k => list.at(k))
    let (.., before, after) = room(j)
    lead.at(j) = before + calc.max(0pt, ..inner(lead, 0))
    trail.at(j) = after + calc.max(0pt, ..inner(trail, 1))
    // a title wider than what is under it runs on to the right
    let (first, last) = ranks-of.at(j)
    if across and first == last {
      let over = calc.max(0pt, titles.at(j).width - calc.max(..laid.at(j).map(i => em.at(i))))
      if dir == "right" { trail.at(j) += over } else { lead.at(j) += over }
    }
  }
  let framed-before = range(nr).map(r => calc.max(0pt, ..range(na).filter(j => ranks-of.at(j).first() == r).map(j => lead.at(j))))
  let framed-after = range(nr).map(r => calc.max(0pt, ..range(na).filter(j => ranks-of.at(j).last() == r).map(j => trail.at(j))))

  // positions along the flow: a gap between ranks holds the widest label on the edges across it
  let rext = range(nr).map(r => calc.max(0pt, ..range(n).filter(v => rank.at(v) == r).map(v => em.at(v))))
  let band-of(k) = {   // the gap a labelled edge's label sits in, or none
    if lsize.at(k) == none { return none }
    if kind.at(k) == "area" {
      let (from, to) = pairs.at(k).map(v => leaves(v).map(i => rank.at(i)))
      return if calc.max(..from) < calc.min(..to) { calc.max(..from) } else if calc.max(..to) < calc.min(..from) { calc.max(..to) }
    }
    let (ra, rb) = (rank.at(pairs.at(k).at(0)), rank.at(pairs.at(k).at(1)))
    if kind.at(k) == "next" or kind.at(k) == "far" { ra } else if kind.at(k) == "back" { rb } else { none }
  }
  // the gaps where a skip or a loop-back may leave or arrive keep a lane free of labels at each rank
  let turns = ()
  for k in range(edges.len()) {
    if kind.at(k) == "far" or kind.at(k) == "wrap" {
      let (ra, rb) = (rank.at(pairs.at(k).at(0)), rank.at(pairs.at(k).at(1)))
      turns += (calc.min(ra, rb), calc.max(ra, rb) - 1)
    }
  }
  let along(labelled) = {
    let gaps = (gap-m,) * calc.max(nr - 1, 0)
    for (k, e) in edges.enumerate() {
      let b = band-of(k)
      if b != none and k in labelled { gaps.at(b) = calc.max(gaps.at(b), lsize.at(k).m + 2 * pad + if b in turns { 2 * lane } else { 0pt }) }
    }
    // frames take their room besides, and a label stays clear between them
    let free = gaps
    for r in range(gaps.len()) { gaps.at(r) += framed-after.at(r) + framed-before.at(r + 1) }
    let mpos = (0pt,)
    for r in range(1, nr) { mpos.push(mpos.at(r - 1) + rext.at(r - 1) / 2 + gaps.at(r - 1) + rext.at(r) / 2) }
    (mpos: mpos, mid: range(nr - 1).map(r => mpos.at(r) + rext.at(r) / 2 + framed-after.at(r) + free.at(r) / 2))
  }
  // does the straight line between two nodes pass through any other node?
  let blocked(a, b, mpos) = {
    let (p, q) = ((u.at(a), mpos.at(rank.at(a))), (u.at(b), mpos.at(rank.at(b))))
    range(n).any(v => {
      if v == a or v == b or v in aside { return false }
      let m = mpos.at(rank.at(v))
      _passes(p, q, (u.at(v) - eu.at(v) / 2 - 4pt, u.at(v) + eu.at(v) / 2 + 4pt, m - em.at(v) / 2 - 4pt, m + em.at(v) / 2 + 4pt))
    })
  }
  let every = range(edges.len())
  let first = along(every.filter(k => kind.at(k) != "far"))
  // forward skips go straight when nothing is in the way (and then their label is in a gap), else round
  let straight = every.filter(k => kind.at(k) == "far" and not blocked(pairs.at(k).at(0), pairs.at(k).at(1), first.mpos))
  let layout = along(every.filter(k => kind.at(k) != "far" or k in straight))
  let straight = straight.filter(k => not blocked(pairs.at(k).at(0), pairs.at(k).at(1), layout.mpos))
  // an edge to the next rank that would clip a sibling (a wide node beside its target) bends in the gap
  let elbows = every.filter(k => kind.at(k) == "next" and blocked(pairs.at(k).at(0), pairs.at(k).at(1), layout.mpos))
  let (mpos, mid) = layout

  let page(u, m) = {
    if dir == "right" { (m, -u) } else if dir == "left" { (-m, -u) } else if dir == "down" { (u, -m) } else { (u, m) }
  }

  // Where the boxes end up, (u, m), and how large, (across, along). `at` counts from the point where the
  // automatic layout has the middle of its first step, x to the right and y down the page.
  let spot = range(n).map(i => (u.at(i), if i in aside { 0pt } else { mpos.at(rank.at(i)) }))
  let ext = range(n).map(i => (eu.at(i), em.at(i)))
  let unpage(x, y) = if dir == "right" { (y, x) } else if dir == "left" { (y, -x) } else if dir == "down" { (x, y) } else { (x, -y) }
  let placed = real.filter(i => nodes.at(i).at != none)
  let moved = placed      // and the automatic ones that had to make way
  for i in placed {
    let (w, h) = drawn.at(i).map(z => z + 1pt)
    spot.at(i) = unpage(..nodes.at(i).at)
    ext.at(i) = if across { (h, w) } else { (w, h) }
  }
  let reach(i, j, z) = (ext.at(i).at(z) + ext.at(j).at(z)) / 2      // how far apart two boxes that touch are
  let meets(i, p, others) = others.any(j => {
    range(2).all(z => calc.abs(p.at(z) - spot.at(j).at(z)) < reach(i, j, z) + 4pt)
  })
  for i in real {
    if i in placed or not meets(i, spot.at(i), placed) { continue }
    // aside to the nearest free place on its own step
    let (here, m) = spot.at(i)
    let row = range(n).filter(j => j != i and calc.abs(m - spot.at(j).at(1)) < reach(i, j, 1) + 4pt)
    let step(j) = reach(i, j, 0) + calc.max(gap-u, 5pt)
    let free = row.map(j => (spot.at(j).at(0) - step(j), spot.at(j).at(0) + step(j))).flatten().filter(z => not meets(i, (z, m), row))
    spot.at(i) = (free.sorted(key: z => calc.abs(z - here)).first(), m)
    moved.push(i)
  }
  // The frames, from where the boxes ended up: (left, right, top, bottom) as `at` counts, y down. `needs` is what
  // one has to be for what it holds.
  let middle(v) = { let (x, y) = page(..spot.at(v)); (x, -y) }
  let rect-of(x, y, w, h) = (x - w / 2, x + w / 2, y - h / 2, y + h / 2)
  let join(rects) = (calc.min(..rects.map(r => r.at(0))), calc.max(..rects.map(r => r.at(1))), calc.min(..rects.map(r => r.at(2))), calc.max(..rects.map(r => r.at(3))))
  let frames = (none,) * na
  let needs = (none,) * na
  for j in order.rev() {
    let area = areas.at(j)
    if j in hollow {
      let i = within.at(j).first()
      let centre = if area.at != none { area.at } else { middle(i) }
      needs.at(j) = rect-of(..centre, calc.max(96pt, titles.at(j).width + 2 * _area-side), calc.max(56pt, titled.at(j) + _area-side + 14pt))
      frames.at(j) = rect-of(..centre, sizes.at(i).width, sizes.at(i).height)
      continue
    }
    let held = join(area.holds.map(id => index.at(id)).map(v => if v < n { rect-of(..middle(v), ..drawn.at(v)) } else { frames.at(v - n) }))
    let left = held.at(0) - _area-side
    let need = (left, calc.max(held.at(1) + _area-side, left + titles.at(j).width + 2 * _area-side), held.at(2) - titled.at(j), held.at(3) + _area-side)
    needs.at(j) = need
    frames.at(j) = if area.at == none and area.size == none { need } else {
      let centre = if area.at != none { area.at } else { ((need.at(0) + need.at(1)) / 2, (need.at(2) + need.at(3)) / 2) }
      let size = if area.size != none { area.size } else { (need.at(1) - need.at(0), need.at(3) - need.at(2)) }
      join((need, rect-of(..centre, ..size)))
    }
  }
  // an area then stands among the boxes as number n + j, for the arrows that join it
  for (l, r, t, b) in frames {
    let (w, h) = (r - l, b - t)
    spot.push(unpage((l + r) / 2, (t + b) / 2))
    ext.push(if across { (h, w) } else { (w, h) })
    drawn.push((w, h))
    least.push((w, h))
    rank.push(-1)
  }
  let middle(v) = { let (x, y) = page(..spot.at(v)); (x, -y) }      // again: a function keeps the lists as they were
  let shape-of(v) = if v < n { nodes.at(v).shape } else { "area" }
  // the boxes an arrow from a to b has to keep clear of
  let obstacles(a, b) = seen.filter(v => v != a and v != b and v not in leaves(a) and v not in leaves(b))
  let around(v, room) = {
    let ((a, m), (w, h)) = (spot.at(v), ext.at(v))
    (a - w / 2 - room, a + w / 2 + room, m - h / 2 - room, m + h / 2 + room)
  }
  let crosses(pts, others) = others.any(v => range(pts.len() - 1).any(j => _passes(pts.at(j), pts.at(j + 1), around(v, 4pt))))

  // The way round for an arrow between a and b whose straight line runs into another box: out of the one, along
  // a free lane beside everything in between, and into the other. The turns and the label's place, or none when
  // no such way is clear. `taken` arrows already go round between these two.
  let way-round(a, b, taken, tell) = {
    let others = obstacles(a, b)
    for z in (1, 0) {      // along the flow if there is room that way, else across it
      let y = 1 - z
      let (lo, hi) = if spot.at(a).at(z) <= spot.at(b).at(z) { (a, b) } else { (b, a) }
      let (s, e) = (spot.at(lo).at(z) + ext.at(lo).at(z) / 2 + lane, spot.at(hi).at(z) - ext.at(hi).at(z) / 2 - lane)
      if e - s < lane { continue }
      let between = others.map(v => around(v, 10pt)).filter(r => r.at(2 * z) < e + 10pt and r.at(2 * z + 1) > s - 10pt)
      if between.len() == 0 { continue }
      let centre = (spot.at(a).at(y) + spot.at(b).at(y)) / 2
      let lanes = ((calc.min(..between.map(r => r.at(2 * y))) - taken * 9pt, -1), (calc.max(..between.map(r => r.at(2 * y + 1))) + taken * 9pt, 1))
      for (c, side) in lanes.sorted(key: l => calc.abs(l.at(0) - centre)) {
        // leave and arrive off the middle, on the lane's side, clear of a plain arrow's head
        let off(v) = {
          let (here, half) = (spot.at(v).at(y), ext.at(v).at(y) / 2)
          let most = calc.min(half / 2 + taken * 10pt, calc.max(half - 4pt, 0pt), calc.abs(c - here))
          if c < here { here - most } else { here + most }
        }
        let turns = ((off(lo), s), (c, s), (c, e), (off(hi), e))
        let word = if tell != none { (c + side * ((if z == 1 { tell.u } else { tell.m }) / 2 + sep), (s + e) / 2) }
        if z == 0 { (turns, word) = (turns.map(p => p.rev()), if word != none { word.rev() }) }
        if lo != a { turns = turns.rev() }
        if not crosses((spot.at(a), ..turns, spot.at(b)), others) { return (turns, word) }
      }
    }
    none
  }
  // the centre of a label beside the middle of the straight line from p to q
  let beside(p, q, tell) = {
    let (dc, dm) = range(2).map(z => q.at(z) - p.at(z))
    let (c, m) = range(2).map(z => (p.at(z) + q.at(z)) / 2)
    if calc.abs(dm) >= calc.abs(dc) {
      (c + (if across { -1 } else { 1 }) * (tell.u / 2 + sep + (if dm == 0pt { 0 } else { calc.abs(dc / dm) }) * tell.m / 2), m)
    } else {
      (c, m + (if across { 1 } else { -1 }) * (tell.m / 2 + sep + calc.abs(dm / dc) * tell.u / 2))
    }
  }
  // where the line from a point in area v to p leaves its frame
  let leaving(v, from, p) = {
    let d = range(2).map(z => p.at(z) - from.at(z))
    let t = calc.min(1, ..range(2).filter(z => d.at(z) != 0pt).map(z => {
      let side = spot.at(v).at(z) + (if d.at(z) > 0pt { 1 } else { -1 }) * ext.at(v).at(z) / 2
      (side - from.at(z)) / d.at(z)
    }))
    range(2).map(z => from.at(z) + d.at(z) * t)
  }
  // where the line from the middle of box v to p leaves the box
  let rim(v, p) = {
    let c = spot.at(v)
    let d = range(2).map(z => p.at(z) - c.at(z))
    let t = calc.min(0.5, ..range(2).filter(z => d.at(z) != 0pt).map(z => ext.at(v).at(z) / 2 / calc.abs(d.at(z))))
    range(2).map(z => c.at(z) + d.at(z) * t)
  }

  // An arrow that takes hold of a point leaves it the way the point faces: straight if the other end lies that
  // way, else by square turns, the shortest of the ways that miss the boxes. (its corners from end to end, (x, y)
  // with y down, whether it is one straight line), or none when both ends are in one place.
  let pointed(k) = edges.at(k).leave != "auto" or edges.at(k).arrive != "auto"
  let wired(k) = pointed(k) or kind.at(k) == "area"      // routed here, by where its ends are
  let wire(k) = {
    let (a, b) = pairs.at(k)
    let twins = range(k).filter(j => wired(j) and (pairs.at(j) == (a, b) or pairs.at(j) == (b, a))).len()
    let stub = lane + calc.min(twins, 3) * 12pt      // each at its own distance, so that two do not run along one line
    // an arrow of an area that says no point starts level with the other end where it can, else from the middle
    let facing(v, other) = {      // (a box is met in its own middle)
      let (mine, its) = (rect-of(..middle(v), ..drawn.at(v)), rect-of(..middle(other), ..drawn.at(other)))
      range(2).map(z => {
        let (from, to) = (calc.max(mine.at(2 * z) + _area-radius, its.at(2 * z)), calc.min(mine.at(2 * z + 1) - _area-radius, its.at(2 * z + 1)))
        if from >= to { middle(v).at(z) } else if other < n { calc.max(from, calc.min(middle(other).at(z), to)) } else { (from + to) / 2 }
      })
    }
    let square(v, room) = {
      let ((x, y), (w, h)) = (middle(v), drawn.at(v))
      (x - w / 2 - room, x + w / 2 + room, y - h / 2 - room, y + h / 2 + room)
    }
    let end(v, other, point) = {
      let (x, y) = middle(v)
      if point == "auto" {
        if v >= n { (x, y) = facing(v, other) }
        return ((x, y), (x, y), none)
      }
      let ((tx, ty), (fx, fy)) = (_touch(shape-of(v), least.at(v), drawn.at(v), point), _points.at(point))
      let far = stub / calc.sqrt(fx * fx + fy * fy)
      ((x + tx, y + ty), (x + tx + fx * far, y + ty + fy * far), (fx, fy))
    }
    let ((p, p1, face-p), (q, q1, face-q)) = (end(a, b, edges.at(k).leave), end(b, a, edges.at(k).arrive))
    let far(p, q) = calc.sqrt(calc.pow((q.at(0) - p.at(0)) / 1pt, 2) + calc.pow((q.at(1) - p.at(1)) / 1pt, 2))
    if far(p, q) < 2 { return none }
    let faces(face, p, q) = face == none or {
      let dot = (face.at(0) * (q.at(0) - p.at(0)) + face.at(1) * (q.at(1) - p.at(1))) / 1pt
      dot >= 0.7 * far(p, q) * calc.sqrt(face.at(0) * face.at(0) + face.at(1) * face.at(1))
    }
    let others = obstacles(a, b).map(v => square(v, 4pt))
    let hits(pts, boxes) = range(pts.len() - 1).map(j => boxes.filter(r => _passes(pts.at(j), pts.at(j + 1), r)).len()).sum(default: 0)
    if faces(face-p, p, q) and faces(face-q, q, p) and hits((p, q), others) == 0 { return ((p, q), true) }

    let ((px, py), (qx, qy), ra, rb) = (p1, q1, square(a, 0pt), square(b, 0pt))
    let round = (ra, rb) + others.filter(r => _passes(p, q, r))
    let (left, right) = (calc.min(..round.map(r => r.at(0))) - stub, calc.max(..round.map(r => r.at(1))) + stub)
    let (top, bottom) = (calc.min(..round.map(r => r.at(2))) - stub, calc.max(..round.map(r => r.at(3))) + stub)
    let (mx, my) = ((px + qx) / 2, (py + qy) / 2)
    let weigh(turns) = {
      let pts = ()      // without the corners that are none
      for z in (p, ..if face-p != none { (p1,) }, ..turns, ..if face-q != none { (q1,) }, q) {
        if pts.len() > 0 and far(pts.last(), z) < 0.5 { continue }
        if pts.len() > 1 {
          let ((x0, y0), (x1, y1)) = pts.slice(-2)
          let (ax, ay, bx, by) = ((x1 - x0) / 1pt, (y1 - y0) / 1pt, (z.at(0) - x1) / 1pt, (z.at(1) - y1) / 1pt)
          if calc.abs(ax * by - ay * bx) < 0.5 and ax * bx + ay * by > 0 { let _ = pts.pop() }
        }
        pts.push(z)
      }
      let cost = 0
      for j in range(pts.len() - 1) {
        let (s, e) = (pts.at(j), pts.at(j + 1))
        cost += far(s, e) + 15
        if calc.abs(s.at(0) - e.at(0)) > 0.5pt and calc.abs(s.at(1) - e.at(1)) > 0.5pt { cost += 60 }
        if j > 0 {      // straight back over itself
          let o = pts.at(j - 1)
          if ((s.at(0) - o.at(0)) * ((e.at(0) - s.at(0)) / 1pt) + (s.at(1) - o.at(1)) * ((e.at(1) - s.at(1)) / 1pt)) < -0.5pt { cost += 1000 }
        }
      }
      // through its own boxes, but for the way out of one it leaves by itself
      cost += 1000 * hits(if face-p == none { pts.slice(1) } else { pts }, (square(a, -1pt),))
      cost += 1000 * hits(if face-q == none { pts.slice(0, -1) } else { pts }, (square(b, -1pt),))
      (cost, pts)
    }
    let few = (
      (), ((qx, py),), ((px, qy),), ((mx, py), (mx, qy)), ((px, my), (qx, my)),
      ((left, py), (left, qy)), ((right, py), (right, qy)), ((px, top), (qx, top)), ((px, bottom), (qx, bottom)),
    )
    let more = (left, right).map(x => (top, bottom).map(y => (((px, y), (x, y), (x, qy)), ((x, py), (x, y), (qx, y))))).flatten().chunks(6)
      .map(c => c.chunks(2))      // round two sides, only where nothing shorter is clear
    let best = none
    for turns in (few, more) {
      let ways = turns.map(weigh).sorted(key: w => w.at(0))
      let clear = ways.find(w => w.at(0) < 1000 and hits(w.at(1), others) == 0)
      if clear != none { return (clear.at(1), false) }
      if best == none { best = ways.first().at(1) }
    }
    (best, false)
  }

  let name(i) = label("n" + str(i))
  let body = ()
  // Back to front: layer by layer, and in each the areas, the arrows and the boxes (fletcher has arrows at -1 and boxes at 0)
  let on(depth, objects) = if depth == 0 { objects } else { _cetz.draw.on-layer(depth, objects) }
  for i in seen {
    let s = nodes.at(i)
    if _parts {
      let speck = _mark(_mark-of.words + i, 0pt, 0pt)
      if s.at("draw", default: none) == none { s.label = speck + [#s.label] } else { s.insert("speck", place(top + left, speck)) }
    }
    if node-layer.at(i) > 0 { s.outline.insert("layer", 10 * node-layer.at(i)) }
    body.push(_fl-node(page(..spot.at(i)), s, name: name(i)))
  }

  let boxes = ()     // (what, u, m, across, along, a box, drawn): every node and label as laid out, for check
  for i in real { boxes.push((str(nodes.at(i).id), ..spot.at(i), ..ext.at(i), true, i in seen)) }
  let paths = ()     // (from, to, points (u, m)): the routes of straight and routed edges, for check
  let used = (0, 0)   // channels taken on the left and on the right
  // where arrows and their labels are seen, as `at` counts, for the areas' titles to keep out of
  let strokes = ()     // ((x, y), (x, y))
  let words-at = ()    // (left, right, top, bottom)
  let at-page(p) = { let (x, y) = page(..p); (x, -y) }
  for (k, e) in edges.enumerate() {
    let (a, b) = pairs.at(k)
    // nor an arrow between an area and what is in it: there is no room for one
    if kind.at(k) == "area" and leaves(a).any(i => i in leaves(b)) { continue }
    let off = hidden(edge-layer.at(k)) or pairs.at(k).any(v => hidden(if v < n { node-layer.at(v) } else { area-layer.at(v - n) }))
    let marks = (end: "->", start: "<-", both: "<->", "none": "-").at(e.heads)
    let paint = if e.colour == none { theme.ink-soft } else { dia(e.colour) }
    let width = e.width + if _parts { (k + 1) * 0.000001pt } else { 0pt }
    let stroke = if e.line == "solid" { width + paint } else { (paint: paint, thickness: width, dash: e.line) }
    let (tail, head, snap) = (name(a), name(b), (auto, auto))
    let (lo, hi) = if rank.at(a) <= rank.at(b) { (a, b) } else { (b, a) }
    let (rl, rh) = (rank.at(lo), rank.at(hi))
    let tell = if lsize.at(k) == none { none } else { lsize.at(k) }
    let label-at = none           // (u, m) of the label's centre, when it is ours to place
    let or-at = none              // and on the other side of the arrow, should another label be there
    let bend = 0deg
    let verts = ()
    let ran = (spot.at(a), spot.at(b))      // from where to where a bent arrow goes
    let before = paths.len()
    if kind.at(k) == "loop" {
      bend = if across { -35deg } else { 35deg }
    } else if kind.at(k) == "far" and k in straight or kind.at(k) == "next" or kind.at(k) == "back" {
      if kind.at(k) == "back" { bend = if across { -35deg } else { 35deg } }
      // the line the label sits beside: centre to centre, or between the two ends of an elbow
      let (p, q) = ((u.at(lo), mpos.at(rl)), (u.at(hi), mpos.at(rh)))
      if k in elbows {
        let (m1, m2) = (mpos.at(rl) + rext.at(rl) / 2 + framed-after.at(rl) + lane, mpos.at(rh) - rext.at(rh) / 2 - framed-before.at(rh) - lane)
        (p, q) = ((u.at(lo), m1), (u.at(hi), m2))
        verts = (p, q).map(z => page(..z))
        paths.push((a, b, ((u.at(a), mpos.at(rank.at(a))), p, q, (u.at(b), mpos.at(rank.at(b))))))
      } else if kind.at(k) != "back" {
        paths.push((a, b, ((u.at(a), mpos.at(rank.at(a))), (u.at(b), mpos.at(rank.at(b))))))
      }
      if tell != none {
        let m = mid.at(rl)
        let line = p.at(0) + (q.at(0) - p.at(0)) * ((m - p.at(1)) / (q.at(1) - p.at(1)))
        let slope = (q.at(0) - p.at(0)) / (q.at(1) - p.at(1))
        let reach = tell.u / 2 + sep + calc.abs(slope) * tell.m / 2
        if kind.at(k) == "back" {
          // the arc bulges away from where a forward edge's label would sit
          let chord = calc.sqrt(calc.pow((q.at(0) - p.at(0)) / 1pt, 2) + calc.pow((q.at(1) - p.at(1)) / 1pt, 2)) * 1pt
          let side = if dir in ("right", "down") { -1 } else { 1 }
          label-at = (line + side * (reach + chord / 2 * calc.tan(17.5deg)), m)
          or-at = (line - side * (reach - chord / 2 * calc.tan(17.5deg)), m)
        } else {
          label-at = (line + (if across { -1 } else { 1 }) * reach, m)
          or-at = (line - (if across { -1 } else { 1 }) * reach, m)
        }
      }
    } else if kind.at(k) != "area" {
      // a skip that would cross a node, or a loop-back over several ranks: out through a free column
      let between = range(n).filter(v => rank.at(v) > rl and rank.at(v) < rh)
      let passed = range(na).filter(j => ranks-of.at(j).first() < rh and ranks-of.at(j).last() > rl and a not in within.at(j) and b not in within.at(j))
      let lows = between.map(v => u.at(v) - eu.at(v) / 2) + passed.map(j => bands.at(j).first())
      let highs = between.map(v => u.at(v) + eu.at(v) / 2) + passed.map(j => bands.at(j).last())
      let (left, right) = (calc.min(..lows) - 10pt, calc.max(..highs) + 10pt)
      let centre = (u.at(lo) + u.at(hi)) / 2
      let side = if calc.abs(left - centre) <= calc.abs(right - centre) { -1 } else { 1 }
      let slot = if side < 0 { 0 } else { 1 }
      let taken = used.at(slot)
      let c = if side < 0 { left - taken * 9pt } else { right + taken * 9pt }
      used.at(slot) += 1
      let (m1, m2) = (mpos.at(rl) + rext.at(rl) / 2 + framed-after.at(rl) + lane, mpos.at(rh) - rext.at(rh) / 2 - framed-before.at(rh) - lane)
      // leave and arrive off the node's centre line, toward the channel, so the edge does not run
      // into the head of the plain edge that arrives there
      let shift(v) = side * calc.min(eu.at(v) / 4 + taken * 10pt, eu.at(v) / 2 - 4pt)
      verts = ((u.at(lo) + shift(lo), m1), (c, m1), (c, m2), (u.at(hi) + shift(hi), m2))
      if rank.at(a) > rank.at(b) { verts = verts.rev() }
      paths.push((a, b, ((u.at(a), mpos.at(rank.at(a))), ..verts, (u.at(b), mpos.at(rank.at(b))))))
      verts = verts.map(p => page(..p))
      if tell != none { label-at = (c + side * (tell.u / 2 + sep), (m1 + m2) / 2) }
    }
    // With boxes placed by hand, an arrow of one that moved, one whose way a moved box is in, and one that went
    // round a box that has left, go by where the boxes are: straight, or round what is in between.
    let ends = (spot.at(a), spot.at(b))
    if wired(k) and a != b {
      paths = paths.slice(0, before)
      (verts, bend, label-at, or-at) = ((), 0deg, none, none)
      let way = wire(k)
      if way == none { continue }
      let (pts, one-line) = way
      ran = (unpage(..pts.first()), unpage(..pts.last()))
      let flat(z) = (z.at(0), -z.at(1))
      let points(j) = if pairs.at(j) == (a, b) { (edges.at(j).leave, edges.at(j).arrive) } else { (edges.at(j).arrive, edges.at(j).leave) }
      if one-line and range(edges.len()).any(j => j != k and pairs.at(j) in ((a, b), (b, a)) and (not wired(j) or j < k and points(j) == points(k))) {
        bend = 25deg      // beside the arrow that already runs along this line
      } else {
        let corners = pts.map(z => unpage(..z))
        paths.push((a, b, corners))
        if e.leave == "auto" { corners.first() = if a < n { rim(a, corners.at(1)) } else { leaving(a, corners.first(), corners.at(1)) } }
        if e.arrive == "auto" { corners.last() = if b < n { rim(b, corners.at(-2)) } else { leaving(b, corners.last(), corners.at(-2)) } }
        if tell != none {
          let long = range(corners.len() - 1).sorted(key: j => -range(2).map(z => calc.abs(corners.at(j).at(z) - corners.at(j + 1).at(z))).sum()).first()
          label-at = beside(corners.at(long), corners.at(long + 1), tell)
        }
      }
      verts = pts.slice(1, -1).map(flat)
      if e.leave != "auto" { (tail, snap.at(0)) = (flat(pts.first()), none) }
      if e.arrive != "auto" { (head, snap.at(1)) = (flat(pts.last()), none) }
      // a frame is nothing fletcher knows: the arrow is told where it ends
      for (end, v, point) in ((0, a, e.leave), (1, b, e.arrive)) {
        if v < n or point != "auto" { continue }
        let (mine, next) = if end == 0 { (pts.first(), pts.at(1)) } else { (pts.last(), pts.at(-2)) }
        let cut = page(..leaving(v, unpage(..mine), unpage(..next)))
        if end == 0 { (tail, snap.at(0)) = (cut, none) } else { (head, snap.at(1)) = (cut, none) }
      }
    } else if placed.len() > 0 and a != b {
      let others = obstacles(a, b)
      let route = if paths.len() > before { paths.last().at(2) } else { ends }
      let long = kind.at(k) == "wrap" or kind.at(k) == "far" and k not in straight
      if a in moved or b in moved or crosses(route, moved.filter(v => v in others)) or long and not crosses(ends, others) {
        if range(2).all(z => calc.abs(ends.at(0).at(z) - ends.at(1).at(z)) < reach(a, b, z)) { continue }      // one box on the other: no room for an arrow
        paths = paths.slice(0, before)
        (verts, bend, label-at, or-at) = ((), 0deg, none, none)
        let twins = range(k).filter(j => not wired(j) and pairs.at(j) in ((a, b), (b, a))).len()
        let round = if crosses(ends, others) { way-round(a, b, twins, tell) }
        if round != none {
          let (turns, word) = round
          paths.push((a, b, (ends.at(0), ..turns, ends.at(1))))
          verts = turns.map(p => page(..p))
          label-at = word
        } else if twins > 0 {      // beside the arrow that already joins these two
          bend = 35deg * twins * (if across { -1 } else { 1 })
        } else {
          paths.push((a, b, ends))
          if tell != none { label-at = beside(rim(a, ends.at(1)), rim(b, ends.at(0)), tell) }
        }
      }
    }
    if or-at != none {
      let on(p, taken) = taken.any(b => calc.abs(b.at(1) - p.at(0)) < (b.at(3) + tell.u) / 2 and calc.abs(b.at(2) - p.at(1)) < (b.at(4) + tell.m) / 2)
      if on(label-at, boxes.filter(b => not b.at(5))) {
        // the other side, or else a line's height along the arrow on either
        let on-by = (label-at, or-at).map(p => (-1, 1).map(way => (p.at(0), p.at(1) + way * (tell.m + 2pt)))).sum()
        let free = (or-at, ..on-by).find(p => not on(p, boxes))
        if free != none { label-at = free }
      }
    }
    if label-at != none { boxes.push((str(e.label), label-at.at(0), label-at.at(1), tell.u, tell.m, false, not off)) }
    // a hidden arrow has had its way and its label's room all the same, so that the others run as they did
    if off {
      paths = paths.slice(0, before)
      continue
    }
    let depth = 10 * edge-layer.at(k)
    if seen-areas.len() > 0 {
      let courses = if bend != 0deg {      // the arc, taken to either side of its chord
        let (p, q) = ran
        let chord = range(2).map(z => q.at(z) - p.at(z))
        let out = (-chord.at(1), chord.at(0)).map(d => d / 2 * calc.tan(calc.abs(bend) / 2))
        (-1, 1).map(side => ((0, 0), (0.25, 0.75), (0.5, 1), (0.75, 0.75), (1, 0)).map(((along, far)) =>
          range(2).map(z => p.at(z) + chord.at(z) * along + out.at(z) * far * side)))
      } else { (if paths.len() > before { paths.last().at(2) } else { ran },) }
      for course in courses {
        let pts = course.map(at-page)
        for j in range(pts.len() - 1) { strokes.push((pts.at(j), pts.at(j + 1))) }
      }
      if label-at != none {
        let ((x, y), w, h) = (at-page(label-at), ..if across { (tell.m, tell.u) } else { (tell.u, tell.m) })
        words-at.push((x - w / 2, x + w / 2, y - h / 2, y + h / 2))
      }
    }
    if _parts and tell != none { words.at(k) = _mark(_mark-of.word + k, 0pt, 0pt) + words.at(k) }
    if label-at != none { body.push(on(depth, _cetz.draw.content(page(..label-at), words.at(k)))) }
    let loose = if tell != none and label-at == none { words.at(k) } else { none }
    if _parts and tell != none {
      let (w, h) = if across { (tell.m, tell.u) } else { (tell.u, tell.m) }
      if loose != none { loose = _mark(_mark-of.label + k, w, h, dy: -h) + loose }
      else { body.push(_cetz.draw.content(page(..label-at), _mark(_mark-of.label + k, w, h, dx: -w / 2, dy: -h / 2))) }
    }
    body.push(fl.edge(tail, ..verts, head, marks, snap-to: snap, stroke: stroke, label: loose, label-side: auto,
      corner-radius: 5pt, ..if bend != 0deg { (bend: bend) }, ..if depth != 0 { (layer: depth - 1) }))
  }

  // Each frame, and its title in the first corner no arrow or box is in: top left, top right, bottom left, bottom right.
  // Where every one is taken it stays top left, over the arrows, on a patch of the area's own tint.
  let taken = words-at + seen.map(i => rect-of(..middle(i), ..drawn.at(i)))
  let titles-at = (none,) * na      // the middle of each
  for j in order {
    if j not in seen-areas { continue }
    let (area, title, (l, r, t, b)) = (areas.at(j), titles.at(j), frames.at(j))
    let (w, h) = (title.width, title.height)
    let corners = ((l + 8pt, t + 6pt), (r - 8pt - w, t + 6pt), (l + 8pt, b - 6pt - h), (r - 8pt - w, b - 6pt - h))
    let room(x, y) = (x - 3pt, x + w + 3pt, y - 2pt, y + h + 3pt)      // letters hang below their line
    let free = corners.find(((x, y)) => {
      let (x0, x1, y0, y1) = room(x, y)
      w == 0pt or (strokes.all(((p, q)) => not _passes(p, q, (x0, x1, y0, y1)))
        and taken.all(((u0, u1, v0, v1)) => x1 <= u0 or x0 >= u1 or y1 <= v0 or y0 >= v1))
    })
    let (x, y) = if free == none { corners.first() } else { free }
    titles-at.at(j) = (x + w / 2, y + h / 2)
    taken.push(room(x, y))
    let depth = 10 * area-layer.at(j)
    let frame = _area-box(area, r - l, b - t, if _parts { _mark(_mark-of.area-frame + j, 0pt, 0pt) })
    body.push(_cetz.draw.on-layer(depth - 2, _cetz.draw.content(page(..spot.at(n + j)), frame)))
    let words = _area-title(area, if _parts { _mark(_mark-of.area-words + j, 0pt, 0pt) + [#area.title] } else { area.title })
    if free == none { words = box(fill: if area.filled { color.mix((_area-paint(area), _area-tint(area)), (theme.paper, 100% - _area-tint(area)), space: rgb) } else { theme.paper }, outset: 2pt, radius: 2pt, words) }
    let (tx, ty) = titles-at.at(j)
    body.push(_cetz.draw.on-layer(depth - if free == none { 0.5 } else { 2 }, _cetz.draw.content((tx, -ty), words)))
  }

  if check {
    let boxes = boxes.filter(b => b.at(6))
    for (i, p) in boxes.enumerate() {
      for q in boxes.slice(i + 1) {
        let overlap = calc.abs(p.at(2) - q.at(2)) < (p.at(4) + q.at(4)) / 2 and calc.abs(p.at(1) - q.at(1)) < (p.at(3) + q.at(3)) / 2
        if overlap and (p.at(5) or q.at(5)) { panic("flow: \"" + p.at(0) + "\" overlaps \"" + q.at(0) + "\"") }
      }
    }
  }
  if check {
    for (a, b, pts) in paths {
      for v in obstacles(a, b) {
        let box = around(v, 0pt)
        for j in range(pts.len() - 1) {
          if _passes(pts.at(j), pts.at(j + 1), box) {
            let end(v) = if v < n { str(nodes.at(v).id) } else { areas.at(v - n).id }
            panic("flow: the edge from \"" + end(a) + "\" to \"" + end(b) + "\" runs through \"" + str(nodes.at(v).id) + "\"")
          }
        }
      }
    }
  }
  if check {
    for j in seen-areas {
      let (l, r, t, b) = frames.at(j)
      for i in seen.filter(i => i not in within.at(j)) {
        let (x0, x1, y0, y1) = rect-of(..middle(i), ..drawn.at(i))
        if x0 < r and x1 > l and y0 < b and y1 > t {
          panic("flow: \"" + str(nodes.at(i).id) + "\" lies in the area \"" + areas.at(j).id + "\", which does not hold it")
        }
      }
    }
  }
  if _parts {
    // an invisible shape at a place as `at` counts it
    let mark-at(x, y, code, w, h, ..rest) = _cetz.draw.content((x, -y), _mark(code, w, h, dx: -w / 2, dy: -h / 2, ..rest))
    for j in seen-areas {
      let title = titles.at(j)
      for (code, (x0, x1, y0, y1)) in ((_mark-of.area, frames.at(j)), (_mark-of.area-least, needs.at(j))) {
        body.push(mark-at((x0 + x1) / 2, (y0 + y1) / 2, code + j, x1 - x0, y1 - y0))
      }
      body.push(mark-at(..titles-at.at(j), _mark-of.area-title + j, title.width, title.height))
      let holds = _points.keys().map(p => _touch("area", drawn.at(n + j), drawn.at(n + j), p))
      body.push(_cetz.draw.content(page(..spot.at(n + j)), _mark(_mark-of.area-points + j, 0pt, 0pt, through: holds)))
    }
    for i in seen {
      for (code, (w, h)) in ((_mark-of.node, drawn.at(i)), (_mark-of.least, least.at(i))) {
        body.push(_cetz.draw.content(page(..spot.at(i)), _mark(code + i, w, h, dx: -w / 2, dy: -h / 2)))
      }
      let holds = _points.keys().map(p => _touch(nodes.at(i).shape, least.at(i), drawn.at(i), p))
      body.push(_cetz.draw.content(page(..spot.at(i)), _mark(_mark-of.points + i, 0pt, 0pt, through: holds)))
    }
    // hung on something that is seen, so that it takes no room of its own
    let (x, y) = page(..spot.at(if seen.len() > 0 { seen.first() } else { n + seen-areas.first() }))
    body.push(_cetz.draw.content((x, y), _mark(_mark-of.origin, 1pt, 1pt, dx: -x, dy: y)))
  }
  let chart = _diagram(..body)
  if not legend { return chart }
  let drawn-edges = range(edges.len()).filter(k => not hidden(edge-layer.at(k))
    and pairs.at(k).all(v => not hidden(if v < n { node-layer.at(v) } else { area-layer.at(v - n) })))
  let under = _key(chosen, seen.map(i => nodes.at(i).at("piece", default: none)), seen-areas.map(j => areas.at(j).kind),
    drawn-edges.map(k => edges.at(k).at("arrow", default: none)), measure(chart).width)
  if under == none { chart } else { stack(dir: ttb, spacing: 9pt, chart, under) }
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
