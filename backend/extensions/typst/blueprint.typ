// Blueprint sheets for vessel-writer's ```blueprint fences. The plan arrives as data (plan.json, written by
// backend/extensions/blueprint.py, which also did all the geometry); this file only draws it: the plan, a
// scale bar, a north arrow, a key and a title block, in the writer's theme colours (sys.inputs, from
// tokens.css). Nothing the author wrote is Typst source here. Docs: docs/blueprint-figures.md.

// --- theme -------------------------------------------------------------------
#let _in(key, fallback) = rgb(sys.inputs.at(key, default: fallback))
#let theme = (
  paper: _in("paper", "#faf8f3"), ink: _in("ink", "#23201a"), ink-soft: _in("ink-soft", "#6b6456"),
  dia: (
    _in("dia-1", "#1f5fa8"), _in("dia-2", "#b5531a"), _in("dia-3", "#2f7a3a"),
    _in("dia-4", "#7d3f98"), _in("dia-5", "#17707a"), _in("dia-6", "#b23a3a"),
  ),
)
#let dia(n) = theme.dia.at(calc.rem(n - 1, 6))
#let _mix(c, amount, base) = color.mix((c, amount), (base, 100% - amount), space: rgb)

// A dark page gets a deeper blue sheet (a blueprint); a light one a pale one (a whiteprint).
#let _dark = {
  let (r, g, b, ..) = theme.paper.rgb().components()
  0.2126 * r / 100% + 0.7152 * g / 100% + 0.0722 * b / 100% < 0.4
}
#let blue = dia(1)
#let sheet-fill = _mix(blue, if _dark { 16% } else { 6% }, theme.paper)
#let ink = _mix(blue, if _dark { 78% } else { 72% }, theme.ink)
#let soft = _mix(ink, 62%, sheet-fill)
#let grid-minor = _mix(blue, if _dark { 24% } else { 16% }, sheet-fill)
#let grid-major = _mix(blue, if _dark { 42% } else { 32% }, sheet-fill)
#let tint(c, amount: 16%) = _mix(c, amount, sheet-fill)

// --- fills -------------------------------------------------------------------
// Tilings are relative to each shape ("self"), never to the parent: a parent-relative tiling is written as a
// second <pattern> that points at the first, and the SVG cleaners (server and page) drop that pointer. A
// shape of the plan starts on a whole metre, so a period that divides the metre (g, a fraction of the unit)
// keeps hatching continuous from one shape to the next.
#let _lines(c, gap, fwd, back, bg, thick: 0.45pt) = tiling(size: (gap, gap), {
  if bg != none { place(rect(width: gap, height: gap, fill: bg, stroke: none)) }
  if fwd { place(line(start: (0pt, gap), end: (gap, 0pt), stroke: thick + c)) }
  if back { place(line(start: (0pt, 0pt), end: (gap, gap), stroke: thick + c)) }
})
#let _dots(c, gap, bg) = tiling(size: (gap, gap), {
  place(rect(width: gap, height: gap, fill: bg, stroke: none))
  place(dx: gap / 2 - 0.5pt, dy: gap / 2 - 0.5pt, circle(radius: 0.5pt, fill: c, stroke: none))
})
#let zone-fill(c, pat, g) = {
  let bg = tint(dia(c), amount: if _dark { 20% } else { 13% })
  let fg = tint(dia(c), amount: if _dark { 55% } else { 42% })
  if pat == "hatch" { _lines(fg, g, true, false, bg) }
  else if pat == "back" { _lines(fg, g, false, true, bg) }
  else if pat == "cross" { _lines(fg, g, true, true, bg) }
  else if pat == "dots" { _dots(fg, g, bg) }
  else { bg }
}
// full-tile walls are hatched (poché); thin ones, which do not start on whole metres, are solid
#let wall-fill(g, thin) = if thin { tint(ink, amount: 55%) } else { _lines(ink, g, true, false, tint(ink, amount: 22%), thick: 0.55pt) }
#let cover-fill(g) = _lines(theme.ink-soft, g, true, true, tint(theme.ink-soft, amount: 14%), thick: 0.4pt)
#let fixture-fill = tint(ink, amount: 10%)

// --- small parts -------------------------------------------------------------
// body centred on (x, y), turned by rot
#let _at(x, y, body, rot: 0deg) = context {
  let b = if rot == 0deg { body } else { rotate(rot, reflow: true, body) }
  let m = measure(b)
  place(top + left, dx: x - m.width / 2, dy: y - m.height / 2, b)
}

#let mark-symbol(shape, c, n, r) = {
  let num(fill) = text(size: r * 0.95, weight: "bold", fill: fill, str(n))
  let body = if shape == "circle" {
    circle(radius: r, fill: sheet-fill, stroke: 0.9pt + c)
  } else if shape == "disc" {
    circle(radius: r, fill: c, stroke: 0.6pt + sheet-fill)
  } else if shape == "square" {
    rect(width: 2 * r, height: 2 * r, fill: sheet-fill, stroke: 0.9pt + c)
  } else if shape == "diamond" {
    polygon(fill: sheet-fill, stroke: 0.9pt + c, (r * 1.2, 0pt), (r * 2.4, r * 1.2), (r * 1.2, r * 2.4), (0pt, r * 1.2))
  } else if shape == "triangle" {
    polygon(fill: sheet-fill, stroke: 0.9pt + c, (r, -0.1 * r), (2.1 * r, 1.8 * r), (-0.1 * r, 1.8 * r))
  } else {
    circle(radius: r * 0.5, fill: sheet-fill, stroke: 1pt + c)
  }
  let size = if shape == "diamond" { 2.4 * r } else if shape == "ring" { r } else { 2 * r }
  box(width: size, height: size, {
    place(body)
    if n != "" { _at(size / 2, size / 2, num(if shape == "disc" { sheet-fill } else { c })) }
  })
}

#let _north(angle) = box(width: 34pt, height: 40pt, {
  let (cx, cy) = (17pt, 23pt)
  let t = angle * 1deg
  let P(x, y) = (cx + x * calc.cos(t) - y * calc.sin(t), cy + x * calc.sin(t) + y * calc.cos(t))
  place(dx: cx - 12pt, dy: cy - 12pt, circle(radius: 12pt, stroke: 0.6pt + ink))
  place(polygon(fill: ink, stroke: 0.6pt + ink, P(0pt, -11pt), P(-4.5pt, 7pt), P(0pt, 3.5pt)))
  place(polygon(fill: sheet-fill, stroke: 0.6pt + ink, P(0pt, -11pt), P(0pt, 3.5pt), P(4.5pt, 7pt)))
  let (nx, ny) = P(0pt, -17pt)
  _at(nx, ny, text(size: 7pt, weight: "bold", fill: ink)[N])
})

#let _scalebar(u, n) = {
  let h = 4pt
  box(width: n * u + 18pt, height: h + 16pt, {
    _at(n * u / 2, 3pt, text(size: 5pt, fill: soft, tracking: 0.08em)[SCALE BAR · METRES])
    for i in range(n) {
      place(dx: i * u, dy: 7pt, rect(width: u, height: h, fill: if calc.even(i) { ink } else { sheet-fill }, stroke: 0.5pt + ink))
    }
    for i in (0, calc.quo(n, 2), n) { _at(i * u, 7pt + h + 5pt, text(size: 5pt, fill: ink)[#i]) }
    _at(n * u + 9pt, 7pt + h / 2, text(size: 5pt, fill: ink)[m])
  })
}

#let _arc-pts(cx, cy, r, from, to, steps: 8) = range(steps + 1).map(i => {
  let t = (from + (to - from) * i / steps) * 1deg
  (cx + r * calc.sin(t), cy - r * calc.cos(t))
})

// the little drawing beside each line of the key
#let swatch(e, thin: false) = box(width: 18pt, height: 11pt, baseline: 2pt, {
  let k = e.kind
  if k == "zone" { place(rect(width: 18pt, height: 11pt, fill: zone-fill(e.c, e.pat, 4.5pt), stroke: 0.4pt + ink)) }
  else if k == "wall" { place(rect(width: 18pt, height: 11pt, fill: wall-fill(3pt, thin), stroke: 0.9pt + ink)) }
  else if k == "fixture" { place(dx: 1pt, dy: 1.5pt, rect(width: 16pt, height: 8pt, fill: fixture-fill, stroke: 0.6pt + ink)) }
  else if k == "cover" { place(dx: 4pt, dy: 0.5pt, rect(width: 10pt, height: 10pt, fill: cover-fill(2.5pt), stroke: 0.5pt + theme.ink-soft)) }
  else if k == "door" {
    place(rect(width: 3pt, height: 11pt, fill: wall-fill(3pt, thin), stroke: 0.6pt + ink))
    place(dx: 15pt, rect(width: 3pt, height: 11pt, fill: wall-fill(3pt, thin), stroke: 0.6pt + ink))
    if e.door == "swing" {
      place(line(start: (3pt, 11pt), end: (3pt, 0pt), stroke: 0.9pt + ink))
      place(curve(stroke: 0.45pt + ink, curve.move((3pt, 0pt)), .._arc-pts(3pt, 11pt, 11pt, 0, 90).slice(1).map(p => curve.line(p))))
    } else if e.door == "double" {
      place(line(start: (3pt, 11pt), end: (3pt, 5pt), stroke: 0.9pt + ink))
      place(line(start: (15pt, 11pt), end: (15pt, 5pt), stroke: 0.9pt + ink))
      place(curve(stroke: 0.45pt + ink, curve.move((3pt, 5pt)), .._arc-pts(3pt, 11pt, 6pt, 0, 90).slice(1).map(p => curve.line(p))))
      place(curve(stroke: 0.45pt + ink, curve.move((15pt, 5pt)), .._arc-pts(15pt, 11pt, 6pt, 0, -90).slice(1).map(p => curve.line(p))))
    } else if e.door == "slide" {
      place(dx: 3pt, dy: 4.6pt, rect(width: 12pt, height: 1.8pt, fill: ink, stroke: none))
      place(dx: 9pt, dy: 4.6pt, rect(width: 12pt, height: 1.8pt, stroke: (paint: ink, thickness: 0.4pt, dash: "densely-dashed")))
    }
  }
  else if k == "mark" { place(dx: 3.5pt, dy: 0pt, mark-symbol(e.shape, dia(e.c), e.n, 5.2pt)) }
  else if k == "patrol" {
    place(line(start: (0pt, 5.5pt), end: (18pt, 5.5pt), stroke: (paint: dia(6), thickness: 0.9pt, dash: "dashed")))
    place(polygon(fill: dia(6), (12pt, 5.5pt), (7pt, 2.5pt), (7pt, 8.5pt)))
  }
  else if k == "event" {
    place(dx: 4pt, dy: 0.5pt, circle(radius: 5pt, fill: sheet-fill, stroke: 0.7pt + ink))
    place(line(start: (9pt, 5.5pt), end: (9pt, 2pt), stroke: 0.7pt + ink))
    place(line(start: (9pt, 5.5pt), end: (11.5pt, 5.5pt), stroke: 0.7pt + ink))
  }
  else if k == "sight" {
    place(polygon(fill: dia(6).transparentize(78%), stroke: (paint: dia(6), thickness: 0.5pt, dash: "dashed"), (1pt, 5.5pt), (18pt, 0pt), (18pt, 11pt)))
  }
})

// --- the drawing -------------------------------------------------------------
#let _stroke(s) = (
  "wall-edge": (paint: ink, thickness: 1.1pt, cap: "square"),
  "grid": 0.3pt + grid-minor, "grid-major": 0.55pt + grid-major,
  "door-leaf": 0.9pt + ink, "door-arc": 0.45pt + ink,
  "door-ghost": (paint: ink, thickness: 0.4pt, dash: "densely-dashed"), "door-track": (paint: ink, thickness: 0.35pt, dash: "dotted"),
  "dim": 0.4pt + ink, "dim-tick": 0.9pt + ink,
  "patrol": (paint: dia(6), thickness: 0.9pt, dash: "dashed"),
  "sight": (paint: dia(6), thickness: 0.5pt, dash: "dashed"),
  "fixture": 0.6pt + ink, "cover": 0.5pt + theme.ink-soft,
).at(s, default: none)

#let _fill(it, u, thin) = {
  let s = it.s
  if s == "zone" { zone-fill(it.c, it.pat, u / 4) }
  else if s == "wall" { wall-fill(u / 5, thin) }
  else if s == "fixture" { fixture-fill }
  else if s == "cover" { cover-fill(u / 7) }
  else if s == "door-leaf" { ink }
  else if s == "sight" { dia(6).transparentize(if _dark { 74% } else { 80% }) }
  else if s == "patrol-arrow" { dia(6) }
  else if s == "route-arrow" or s == "route-later-arrow" { dia(it.c) }
  else { none }
}

#let _label(it, u) = {
  let s = it.s
  if s == "room" {
    box(fill: sheet-fill.transparentize(18%), inset: (x: 2pt, y: 1.5pt), radius: 1pt, align(center, stack(spacing: 2.5pt,
      text(size: 7pt, weight: "bold", tracking: 0.06em, fill: ink, it.t),
      text(size: 5pt, fill: soft, it.at("sub", default: "")))))
  } else if s == "note" {
    text(size: 5.5pt, fill: theme.ink-soft, it.t)
  } else if s == "grid-label" {
    text(size: 5pt, fill: soft, it.t)
  } else if s == "dim-text" {
    box(fill: sheet-fill, inset: (x: 1pt), text(size: 5.5pt, fill: ink, it.t))
  } else if s == "lock" {
    box(fill: sheet-fill, stroke: 0.5pt + dia(6), inset: (x: 1.2pt, y: 1pt), radius: 1pt, text(size: 4.2pt, weight: "bold", fill: dia(6), it.t))
  } else if s == "fixture-label" {
    let room = it.at("fit", default: 1) * u
    context {
      let sizes = (5pt, 4.4pt, 3.8pt).filter(z => measure(text(size: z, it.t)).width <= room)
      if sizes.len() > 0 { text(size: sizes.first(), fill: ink, tracking: 0.04em, it.t) }
    }
  } else {
    text(size: 5.5pt, it.t)
  }
}

#let plan-canvas(plan) = {
  let u = plan.unit * 1pt
  let (vx0, vy0, vx1, vy1) = plan.view
  let pt(p) = ((p.at(0) - vx0) * u, (p.at(1) - vy0) * u)
  let items = plan.items
  let thin = plan.wall < 1
  let fill(it) = _fill(it, u, thin)
  // an actor's route takes the actor's colour: dash-dot for its own route, dots for one an event gives it
  let stroke(it) = if it.s == "route" { (paint: dia(it.c), thickness: 1pt, dash: "dash-dotted") }
    else if it.s == "route-later" { (paint: dia(it.c), thickness: 0.8pt, dash: "dotted") }
    else { _stroke(it.s) }
  box(width: (vx1 - vx0) * u, height: (vy1 - vy0) * u, {
    for it in items {
      let k = it.k
      if k == "rect" {
        let (x, y) = pt((it.x, it.y))
        place(dx: x, dy: y, rect(width: it.w * u, height: it.h * u, fill: fill(it), stroke: _stroke(it.s)))
      } else if k == "seg" {
        place(line(start: pt(it.a), end: pt(it.b), stroke: _stroke(it.s)))
      } else if k == "poly" {
        let pts = it.p.map(pt)
        if it.z {
          place(polygon(fill: fill(it), stroke: stroke(it), ..pts))
        } else {
          place(curve(stroke: stroke(it), curve.move(pts.first()), ..pts.slice(1).map(p => curve.line(p))))
        }
      }
    }
    for it in items.filter(it => it.k == "mark") {
      let (x, y) = pt((it.x, it.y))
      let r = 0.34 * u
      let size = if it.shape == "diamond" { 2.4 * r } else if it.shape == "ring" { r } else { 2 * r }
      place(dx: x - size / 2, dy: y - size / 2, mark-symbol(it.shape, dia(it.c), it.n, r))
    }
    for it in items.filter(it => it.k == "text") {
      let (x, y) = pt((it.x, it.y))
      _at(x, y, _label(it, u), rot: it.at("r", default: 0) * 1deg)
    }
  })
}

// --- the sheet ---------------------------------------------------------------
#let sheet(plan) = {
  set page(width: auto, height: auto, margin: 6pt, fill: none)
  set text(font: "DejaVu Sans Mono", size: 6pt, fill: ink)
  let u = plan.unit * 1pt
  let width = (plan.view.at(2) - plan.view.at(0)) * u
  let cols = calc.max(1, calc.floor(width / 165pt))
  let entry(e) = grid(columns: (20pt, 1fr), column-gutter: 4pt, align: horizon, swatch(e, thin: plan.wall < 1), {
    text(size: 6pt, e.label)
    if e.kind == "zone" { text(size: 5pt, fill: soft)[ · #e.area m²] }
    if e.kind == "door" and e.lock != "" {
      h(3pt)
      box(stroke: 0.5pt + dia(6), inset: (x: 1.2pt, y: 1pt), radius: 1pt, baseline: 1pt, text(size: 4.2pt, weight: "bold", fill: dia(6), e.lock))
    }
  })
  let key = block(width: width, {
    text(size: 5.5pt, weight: "bold", tracking: 0.12em)[KEY]
    v(3pt)
    grid(columns: (1fr,) * cols, column-gutter: 8pt, row-gutter: 4pt, ..plan.legend.map(entry))
  })
  let fields = plan.fields
  let fcols = calc.max(2, calc.min(fields.len(), calc.floor(width / 92pt)))
  let pad = calc.rem(fcols - calc.rem(fields.len(), fcols), fcols)
  let title = block(width: width, grid(
    columns: (1fr,) * fcols, stroke: 0.5pt + ink, inset: (x: 5pt, y: 4pt),
    grid.cell(colspan: fcols, inset: (x: 6pt, y: 6pt), stack(spacing: 4pt,
      text(size: 15pt, weight: "bold", tracking: 0.08em, upper(plan.title)),
      if plan.subtitle != "" { text(size: 6.5pt, fill: soft, plan.subtitle) },
    )),
    ..fields.map(f => stack(spacing: 2.5pt, text(size: 4.6pt, fill: soft, tracking: 0.1em, f.at(0)), text(size: 6.5pt, f.at(1)))),
    ..range(pad).map(_ => []),
  ))
  let bar = if calc.max(plan.width, plan.height) > 60 { 10 } else { 5 }
  box(fill: sheet-fill, stroke: 1.2pt + ink, inset: 3pt,
    box(stroke: 0.4pt + ink, inset: 9pt, stack(spacing: 9pt,
      plan-canvas(plan),
      block(width: width, grid(columns: (1fr, auto), align: (left + top, right + top), _scalebar(u, bar), _north(plan.north))),
      key,
      title,
    )))
}
