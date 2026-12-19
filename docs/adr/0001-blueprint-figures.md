# ADR 0001: Blueprint figures (CAD-style plans in the writer)

Status: accepted, 2026-12-19. Branch `cad-blueprints`.

## Context

Jean wants "a CAD interpretation platform, similar to how we do typst for diagrams, that will let us create
legitimate blueprints for map layouts". The first user is level design for Bleedthrough, a top-down heist on a
1 m tile grid whose level is an ASCII array (`const MAP` in `scripts/world.gd`). "Legitimate" means drawing
conventions: walls with thickness, door openings with swing arcs, sliding doors, room labels with areas,
dimension lines, a coordinate grid, north arrow, scale bar, title block, zone fills and hatching. Game
annotations go on top: spawn, exits, interactables, guard posts, patrol routes, sight cones, cover.

What the source and the pipeline must give us:

1. A readable text source Jean can edit on a phone.
2. Real CAD output: SVG on the page, DXF for export.
3. A safe, sandboxed render, the same standard as the `typst` fence.
4. No heavy install.

## Options

| Option | Phone-editable source | SVG / DXF | Safety | Install |
|---|---|---|---|---|
| OpenSCAD 2D, `projection()` to SVG | no: a CSG program, coordinates for every wall | yes / yes | a new binary to sandbox; it is a full language | apt, about 100 MB with Qt; 3D-first |
| CadQuery or build123d | no: Python | yes / yes | the source *is* Python: arbitrary code | OCCT wheels, hundreds of MB |
| ezdxf (Python) | only with a language on top | via a separate path / yes | fine as a library, but it is not a source format | a pip package |
| maker.js | no: JavaScript | yes / yes | the source is JS: arbitrary code | node package |
| Typst + cetz, a blueprint helper library | moderate: function calls, brackets, quotes | yes / no | already sandboxed, no new surface | none, already installed |
| A purpose-built plan language | yes: line per fact, the map pasted as is | whatever we write | a parser, which is new surface | none |

The Typst + cetz route deserved real weight, because it adds no attack surface. On its own it falls
short in two places. Its source is Typst, so a level is a nest of parentheses, strings and commas, which is
hard to type on a phone. And Typst cannot write DXF, so the drawing could never leave the page as CAD.
Getting a tile grid or DXF out would mean evaluating the author's Typst to recover the geometry.

## Decision

A ```` ```blueprint ```` fence holding a small declarative plan language, **compiled in Python to a display list
that is drawn by a fixed Typst program inside the existing typst sandbox**, and written out as DXF by the
same Python.

- **Source.** Line-based: `title Halcyon Block`, `door K slide keycard Keycard door`, `patrol 11,1 26,1 26,4 11,4 loop`.
  The level's ASCII map is pasted in a `map … end` block exactly as the game has it, and every character is
  given a meaning by one legend line. It has no expressions, loops or imports. It is data. It types fine on a
  phone. Spec: `docs/blueprint-figures.md`.
- **Compile** (`backend/extensions/blueprint.py`, standard library only). The parser has caps on size, map
  dimensions and every count. It turns the plan into geometry in metres on named layers: walls as a hatched
  poché with merged outlines, door leaves, swing arcs and slide tracks, zone fills, rooms with areas,
  dimensions, the grid, routes, and sight cones ray-cast against the walls.
- **Draw.** The display list is written as `plan.json` next to `blueprint.typ`, a fixed Typst program in the
  repository, and compiled by `typst_figures`' own sandbox: bubblewrap or sandbox-exec, no network, a wall
  clock limit, a memory limit, the SVG allowlist cleaner and the on-disk cache. The author's text reaches
  Typst only as JSON read with `json()`, never as Typst source, so it cannot run anything there. The typst
  sandbox stays as a second wall behind the parser. Theme colours, fonts, the cache key scheme and the
  client's lazy shadow-root drawing are the typst fence's, unchanged.
- **Export.** The same display list becomes DXF R12, which has layers, lines, polylines, arcs and text and is
  read by every CAD program. The parsed plan becomes JSON level data and the ASCII rows, which can be pasted
  into `world.gd`. None of this needs the sandbox, because nothing is evaluated.
- **No new dependency.** No ezdxf: DXF R12 is a few hundred lines of plain text, written by hand and checked
  by a test. No new binary, no new package in `typst.lock`.

## Consequences

- One source is both the drawing and the level. The map block is the game's `MAP`; edits flow both ways by
  copy and paste today, or by a tool in the game repo that reads the JSON export.
- New attack surface is a parser in Python that evaluates nothing, with every count capped, and behind it the
  same sandbox the typst fence already relies on.
- The renderer is a fixed program, so a plan cannot reach for cetz or fletcher. A one-off drawing that needs
  more than the language offers is still a ```` ```typst ```` fence.
- The language is tile-based. Walls that are not on the grid, curves and multi-storey plans are out of scope.
  They would extend the same display list, and the Typst and DXF writers would barely change.
- DXF R12 has no HATCH entity, so zone fills export as closed outlines on their own layers, not as hatches.

## Addendum: actions (phase 2, same day)

Jean asked for plans that move: "could we model actions in our CAD drawings, and have it loop through those
movements on the page?" The language took this the way it takes everything else, as more lines of facts:
`actor NAME [kind] [speed] [fov] [range] route ... [loop]` with `wait` and `turn` steps, `event T door X open`,
`event T NAME route ...` and `timeline S`. No expressions, no scripting, the same caps.

- **Motion is data, computed on the server.** `timeline()` turns every actor into keyframes (t, x, y, heading)
  over the loop, so one source always gives one animation, and decides by sampling every 0.1 s when a guard's
  cone holds the player with nothing in between. The render answer carries this as `motion` beside the SVG.
- **The SVG stays still.** No SMIL, no script, nothing new through the cleaners. A small page module
  (`static/blueprint-motion.js`, loaded only when a blueprint has actors) draws an SVG overlay in the
  figure's shadow root, interpolates the keyframes, ray-casts the cones it draws with the same tile stepping as
  the server, and adds play/pause, a scrubber marked where the player is seen, and a speed. Reduced motion
  starts it paused.
- **The still drawing still documents the plan.** Routes are drawn in each actor's colour, starts numbered,
  events listed in the key, and the DXF and level JSON carry all of it.

The timeline runs in the server's process, outside the typst sandbox, so after review it got its own bounds:
a wall clock for the whole of a plan's parse, geometry and timeline, a two-at-a-time semaphore, at most 16
guard-and-player pairs, a ray-step budget for who sees whom (door states precomputed as one flat grid per
stretch between door events), a total keyframe cap, and size caps on plan.json and the motion. The worst case
the caps allow finishes or is refused in about a second. Loops are made seamless by choosing the period: the
shortest length at which every loop fits a whole number of rounds, each allowed to stand up to 5% longer at its
first point.

What it does not do: pathfinding (routes are straight legs between the points given, and a leg through a wall
is an error), actors blocking each other's sight, or the full-screen viewer playing the motion.
