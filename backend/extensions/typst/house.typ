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
  io: "parallelogram", db: "dbcyl", house: "house", chevron: "chevron",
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
// limit is the number for a box, its smallest size, a label and the origin, and a stroke width a few
// millionths wider for an arrow. A mark takes no room, so the drawing is the same with and without them.
#let _parts = "parts" in sys.inputs
#let _mark(code, w, h, dx: 0pt, dy: 0pt) = box(width: 0pt, height: 0pt, place(top + left, dx: dx, dy: dy,
  rect(width: w, height: h, fill: none, stroke: (paint: rgb(0, 0, 0, 0), thickness: 1pt, miter-limit: code))))
#let _mark-of = (node: 100000, least: 200000, label: 300000, origin: 400000)

// `at` and `size` as two lengths in points, or an error that names the node
#let _pair(id, key, value, low, high) = {
  let start = "flow: node \"" + str(id) + "\": " + key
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
  let spec = (id: n.at(0), label: n.at(1), shape: "rect", kind: none, at: none, size: none, outline: (:))
  for o in n.slice(2) {
    if type(o) == int { spec.kind = o }
    else if type(o) == str and o in _shapes { spec.shape = o }
    else if type(o) == dictionary {
      // a key that is not known here is let through: a chart may carry more about a node than this draws
      for (k, v) in o { if k in ("id", "label", "shape", "at", "size") or k == "kind" and type(v) == int { spec.insert(k, v) } }
    }
    else { panic("flow: node \"" + str(spec.id) + "\" has an option I do not know: " + repr(o) + ". Shapes: " + _shapes.keys().join(", ") + "; a colour is an integer 1 to 6") }
  }
  if spec.kind == none { spec.kind = _shape-kind.at(spec.shape, default: 1) }
  if spec.at != none { spec.at = _pair(spec.id, "at", spec.at, -5000pt, 5000pt) }
  if spec.size != none { spec.size = _pair(spec.id, "size", spec.size, 0pt, 2000pt) }
  spec
}

// What fletcher has to be told for a shape to be drawn exactly `size` large, when `least` is what it takes to
// hold its text. The slanted parts (a skewed side, a point, a roof, a lid) take their usual share of the room
// there is, and never so much that the text would need more than `size`.
#let _outline(shape, least, size) = {
  let ((w, h), (lw, lh)) = (size, least)
  if shape == "circle" { return (radius: w / 2) }
  if shape == "io" {
    let skew = calc.min(h * calc.tan(20deg), (w - lw) / 1.5 + lh * calc.tan(20deg))
    return (width: w - 1.5 * skew, height: h, angle: calc.atan(skew / h))
  }
  if shape == "hex" {
    let point = calc.min(h * calc.tan(30deg), (w - lw) / 0.8 + lh * calc.tan(30deg))
    return (width: w - 0.8 * point, height: h, angle: calc.atan(point / h))
  }
  if shape == "house" {
    let roof = calc.min(w / 2 * calc.tan(10deg), h - lh + lw / 2 * calc.tan(10deg))
    return (width: w, height: h - roof, angle: calc.atan(roof / (w / 2)))
  }
  if shape == "chevron" {
    let point = calc.min(w / 2 * calc.tan(10deg), (h - lh) / 1.6 + lw / 2 * calc.tan(10deg))
    return (width: w, height: h - 1.6 * point, angle: calc.atan(point / (w / 2)))
  }
  if shape == "db" {
    let lid = calc.min(w / 2 * calc.sin(8deg), (h - lh) / 1.5 + lw / 2 * calc.sin(8deg))
    return (width: w, height: h - 1.5 * lid, tilt: calc.asin(lid / (w / 2)))
  }
  (width: w, height: h, fit: 0)
}

#let _fl-node(pos, s, name: none) = {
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
  let spec = (from: e.at(0), to: e.at(1), label: none, flags: ())
  if e.len() > 2 { spec.label = e.at(2) }
  if e.len() > 3 { spec.flags = e.slice(3) }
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

/// A flowchart. nodes: ("id", "Label", ..options) with options a shape name ("pill", "diamond",
/// "circle", "db", "io", "hex", ...) and/or a colour 1 to 6. edges: ("from", "to", "label", ..flags)
/// with flags "dashed", "plain" (no arrowhead) or "both". Without edges the nodes are chained in order;
/// edges: none draws no arrows. A node may also have a dictionary with the place of its centre and the least
/// size of its box, (at: (120pt, 40pt), size: (90pt, 34pt)), either on its own.
/// dir: "right" (default), "down", "left" or "up". gap: space between nodes, a length or (x, y).
/// The layout works from the nodes' and labels' measured sizes: a gap between ranks grows to hold the
/// labels on the edges across it, siblings are spaced by their real size, and an edge that would cross a
/// node is routed around it. check: true makes a node or label that overlaps another an error.
#let flow(nodes, edges: (), dir: "right", gap: auto, check: false) = context {
  if dir not in ("right", "down", "left", "up") {
    panic("flow: dir is \"right\", \"down\", \"left\" or \"up\", got " + repr(dir))
  }
  let nodes = nodes.map(_node)
  let edges = if edges == none { () } else if edges.len() == 0 {
    range(1, nodes.len()).map(i => i - 1).map(i => (nodes.at(i).id, nodes.at(i + 1).id))
  } else { edges }.map(_edge)
  let n = nodes.len()
  if n == 0 { return if _parts { place(_mark(_mark-of.origin, 1pt, 1pt)) } }
  let across = dir in ("right", "left")
  let (gx, gy) = if gap == auto { if across { (34pt, 18pt) } else { (18pt, 28pt) } } else if type(gap) == array { gap } else { (gap, gap) }
  let (gap-m, gap-u) = if across { (gx, gy) } else { (gy, gx) }   // along the flow, and across it
  let pad = 5pt         // clearance round a label
  let sep = 3pt         // a label's distance from its edge
  let lane = 11pt       // how far into a gap a routed edge runs along it

  let index = (:)
  for (i, s) in nodes.enumerate() { index.insert(str(s.id), i) }
  let at(id) = {
    let i = index.at(str(id), default: none)
    if i == none { panic("flow: an edge names \"" + str(id) + "\", which is not a node. Nodes: " + nodes.map(s => str(s.id)).join(", ")) }
    i
  }
  let pairs = edges.map(e => (at(e.from), at(e.to)))
  let fwd = pairs.filter(p => p.at(0) < p.at(1))
  let rank = _ranks(n, fwd)
  let nr = calc.max(..rank) + 1

  // measured sizes, along the flow (m) and across it (u)
  let sizes = ()
  let known = (:)      // nodes alike in shape and text are measured once
  for s in nodes {
    let key = s.shape + "|" + repr(s.label)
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

  // positions along the flow: a gap between ranks holds the widest label on the edges across it
  let rext = range(nr).map(r => calc.max(..range(n).filter(v => rank.at(v) == r).map(v => em.at(v))))
  let band-of(k) = {   // the gap a labelled edge's label sits in, or none
    if lsize.at(k) == none { return none }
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
  let along(bands) = {
    let gaps = (gap-m,) * calc.max(nr - 1, 0)
    for (k, e) in edges.enumerate() {
      let b = band-of(k)
      if b != none and k in bands { gaps.at(b) = calc.max(gaps.at(b), lsize.at(k).m + 2 * pad + if b in turns { 2 * lane } else { 0pt }) }
    }
    let mpos = (0pt,)
    for r in range(1, nr) { mpos.push(mpos.at(r - 1) + rext.at(r - 1) / 2 + gaps.at(r - 1) + rext.at(r) / 2) }
    (mpos: mpos, mid: range(nr - 1).map(r => mpos.at(r) + rext.at(r) / 2 + gaps.at(r) / 2))
  }
  // does the straight line between two nodes pass through any other node?
  let blocked(a, b, mpos) = {
    let (p, q) = ((u.at(a), mpos.at(rank.at(a))), (u.at(b), mpos.at(rank.at(b))))
    range(n).any(v => {
      if v == a or v == b { return false }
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
  let spot = range(n).map(i => (u.at(i), mpos.at(rank.at(i))))
  let ext = range(n).map(i => (eu.at(i), em.at(i)))
  let placed = range(n).filter(i => nodes.at(i).at != none)
  let moved = placed      // and the automatic ones that had to make way
  for i in placed {
    let ((x, y), (w, h)) = (nodes.at(i).at, drawn.at(i).map(z => z + 1pt))
    spot.at(i) = if dir == "right" { (y, x) } else if dir == "left" { (y, -x) } else if dir == "down" { (x, y) } else { (x, -y) }
    ext.at(i) = if across { (h, w) } else { (w, h) }
  }
  let reach(i, j, z) = (ext.at(i).at(z) + ext.at(j).at(z)) / 2      // how far apart two boxes that touch are
  let meets(i, p, others) = others.any(j => {
    range(2).all(z => calc.abs(p.at(z) - spot.at(j).at(z)) < reach(i, j, z) + 4pt)
  })
  for i in range(n) {
    if i in placed or not meets(i, spot.at(i), placed) { continue }
    // aside to the nearest free place on its own step
    let (here, m) = spot.at(i)
    let row = range(n).filter(j => j != i and calc.abs(m - spot.at(j).at(1)) < reach(i, j, 1) + 4pt)
    let step(j) = reach(i, j, 0) + calc.max(gap-u, 5pt)
    let free = row.map(j => (spot.at(j).at(0) - step(j), spot.at(j).at(0) + step(j))).flatten().filter(z => not meets(i, (z, m), row))
    spot.at(i) = (free.sorted(key: z => calc.abs(z - here)).first(), m)
    moved.push(i)
  }
  let around(v, room) = {
    let ((a, m), (w, h)) = (spot.at(v), ext.at(v))
    (a - w / 2 - room, a + w / 2 + room, m - h / 2 - room, m + h / 2 + room)
  }
  let crosses(pts, others) = others.any(v => range(pts.len() - 1).any(j => _passes(pts.at(j), pts.at(j + 1), around(v, 4pt))))

  // The way round for an arrow between a and b whose straight line runs into another box: out of the one, along
  // a free lane beside everything in between, and into the other. The turns and the label's place, or none when
  // no such way is clear. `taken` arrows already go round between these two.
  let way-round(a, b, taken, tell) = {
    let others = range(n).filter(v => v != a and v != b)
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
  // the centre of a label beside the straight line from a to b, halfway between the two boxes
  let beside(a, b, tell) = {
    let (p, q) = (spot.at(a), spot.at(b))
    let d = range(2).map(z => q.at(z) - p.at(z))
    let leaves(v) = calc.min(0.5, ..range(2).filter(z => d.at(z) != 0pt).map(z => ext.at(v).at(z) / 2 / calc.abs(d.at(z))))
    let t = (leaves(a) + 1 - leaves(b)) / 2
    let (c, m) = range(2).map(z => p.at(z) + d.at(z) * t)
    if calc.abs(d.at(1)) >= calc.abs(d.at(0)) {
      (c + (if across { -1 } else { 1 }) * (tell.u / 2 + sep + calc.abs(d.at(0) / d.at(1)) * tell.m / 2), m)
    } else {
      (c, m + (if across { 1 } else { -1 }) * (tell.m / 2 + sep + calc.abs(d.at(1) / d.at(0)) * tell.u / 2))
    }
  }

  let name(i) = label("n" + str(i))
  let body = ()
  for (i, s) in nodes.enumerate() { body.push(_fl-node(page(..spot.at(i)), s, name: name(i))) }

  let boxes = ()     // (what, u, m, across, along): every node and label as laid out, for check
  for i in range(n) { boxes.push((str(nodes.at(i).id), ..spot.at(i), ..ext.at(i), true)) }
  let paths = ()     // (from, to, points (u, m)): the routes of straight and routed edges, for check
  let used = (0, 0)   // channels taken on the left and on the right
  for (k, e) in edges.enumerate() {
    let (a, b) = pairs.at(k)
    let marks = if "plain" in e.flags { "-" } else if "both" in e.flags { "<->" } else { "->" }
    let stroke = 0.9pt + theme.ink-soft
    if "dashed" in e.flags { stroke = (paint: theme.ink-soft, thickness: 0.9pt, dash: "dashed") }
    let (lo, hi) = if rank.at(a) <= rank.at(b) { (a, b) } else { (b, a) }
    let (rl, rh) = (rank.at(lo), rank.at(hi))
    let tell = if lsize.at(k) == none { none } else { lsize.at(k) }
    let label-at = none           // (u, m) of the label's centre, when it is ours to place
    let bend = 0deg
    let verts = ()
    let before = paths.len()
    if kind.at(k) == "loop" {
      bend = if across { -35deg } else { 35deg }
    } else if kind.at(k) == "far" and k in straight or kind.at(k) == "next" or kind.at(k) == "back" {
      if kind.at(k) == "back" { bend = if across { -35deg } else { 35deg } }
      // the line the label sits beside: centre to centre, or between the two ends of an elbow
      let (p, q) = ((u.at(lo), mpos.at(rl)), (u.at(hi), mpos.at(rh)))
      if k in elbows {
        let (m1, m2) = (mpos.at(rl) + rext.at(rl) / 2 + lane, mpos.at(rh) - rext.at(rh) / 2 - lane)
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
        } else {
          label-at = (line + (if across { -1 } else { 1 }) * reach, m)
        }
      }
    } else {
      // a skip that would cross a node, or a loop-back over several ranks: out through a free column
      let between = range(n).filter(v => rank.at(v) > rl and rank.at(v) < rh)
      let lows = between.map(v => u.at(v) - eu.at(v) / 2)
      let highs = between.map(v => u.at(v) + eu.at(v) / 2)
      let (left, right) = (calc.min(..lows) - 10pt, calc.max(..highs) + 10pt)
      let centre = (u.at(lo) + u.at(hi)) / 2
      let side = if calc.abs(left - centre) <= calc.abs(right - centre) { -1 } else { 1 }
      let slot = if side < 0 { 0 } else { 1 }
      let taken = used.at(slot)
      let c = if side < 0 { left - taken * 9pt } else { right + taken * 9pt }
      used.at(slot) += 1
      let (m1, m2) = (mpos.at(rl) + rext.at(rl) / 2 + lane, mpos.at(rh) - rext.at(rh) / 2 - lane)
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
    if placed.len() > 0 and a != b {
      let others = range(n).filter(v => v != a and v != b)
      let route = if paths.len() > before { paths.last().at(2) } else { ends }
      let long = kind.at(k) == "wrap" or kind.at(k) == "far" and k not in straight
      if a in moved or b in moved or crosses(route, moved.filter(v => v != a and v != b)) or long and not crosses(ends, others) {
        if range(2).all(z => calc.abs(ends.at(0).at(z) - ends.at(1).at(z)) < reach(a, b, z)) { continue }      // one box on the other: no room for an arrow
        paths = paths.slice(0, before)
        (verts, bend, label-at) = ((), 0deg, none)
        let twins = pairs.slice(0, k).filter(p => p == (a, b) or p == (b, a)).len()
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
          if tell != none { label-at = beside(a, b, tell) }
        }
      }
    }
    if label-at != none {
      boxes.push((str(e.label), label-at.at(0), label-at.at(1), tell.u, tell.m, false))
      body.push(_cetz.draw.content(page(..label-at), words.at(k)))
    }
    let loose = if tell != none and label-at == none { words.at(k) } else { none }
    if _parts {
      if type(stroke) == dictionary { stroke.thickness += (k + 1) * 0.000001pt } else { stroke = 0.9pt + (k + 1) * 0.000001pt + theme.ink-soft }
      if tell != none {
        let (w, h) = if across { (tell.m, tell.u) } else { (tell.u, tell.m) }
        if loose != none { loose = _mark(_mark-of.label + k, w, h, dy: -h) + loose }
        else { body.push(_cetz.draw.content(page(..label-at), _mark(_mark-of.label + k, w, h, dx: -w / 2, dy: -h / 2))) }
      }
    }
    body.push(fl.edge(name(a), ..verts, name(b), marks, stroke: stroke, label: loose, label-side: auto,
      corner-radius: 5pt, ..if bend != 0deg { (bend: bend) }))
  }

  if check {
    for (i, p) in boxes.enumerate() {
      for q in boxes.slice(i + 1) {
        let overlap = calc.abs(p.at(2) - q.at(2)) < (p.at(4) + q.at(4)) / 2 and calc.abs(p.at(1) - q.at(1)) < (p.at(3) + q.at(3)) / 2
        if overlap and (p.at(5) or q.at(5)) { panic("flow: \"" + p.at(0) + "\" overlaps \"" + q.at(0) + "\"") }
      }
    }
  }
  if check {
    for (a, b, pts) in paths {
      for v in range(n).filter(v => v != a and v != b) {
        let box = around(v, 0pt)
        for j in range(pts.len() - 1) {
          if _passes(pts.at(j), pts.at(j + 1), box) {
            panic("flow: the edge from \"" + str(nodes.at(a).id) + "\" to \"" + str(nodes.at(b).id) + "\" runs through \"" + str(nodes.at(v).id) + "\"")
          }
        }
      }
    }
  }
  if _parts {
    for i in range(n) {
      for (code, (w, h)) in ((_mark-of.node, drawn.at(i)), (_mark-of.least, least.at(i))) {
        body.push(_cetz.draw.content(page(..spot.at(i)), _mark(code + i, w, h, dx: -w / 2, dy: -h / 2)))
      }
    }
    let (x, y) = page(..spot.at(0))
    body.push(_cetz.draw.content((x, y), _mark(_mark-of.origin, 1pt, 1pt, dx: -x, dy: y)))
  }
  _diagram(..body)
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
