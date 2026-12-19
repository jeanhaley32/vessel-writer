# Blueprint figures

A fenced block tagged `blueprint` in a document or in the chat is drawn as an architectural plan, in the
writer's colours, on the server: walls with thickness, door openings with swing arcs and sliding doors, zone
fills and hatching, room names with their areas, dimension lines, a coordinate grid, a scale bar, a north
arrow, a key and a title block. A game layer goes on top: spawns, exits, interactables, guard posts, patrol
routes, sight cones ray-cast against the walls, and cover.

The same block downloads, from the bar under the drawing, as **DXF** (any CAD program, metres, one layer per
kind of thing), as **level JSON** (tiles, rooms, doors, marks, routes) and as the **ASCII map** rows. So one
blueprint is both the drawing and the level data. Why it works this way: `docs/adr/0001-blueprint-figures.md`.

## The idea

The plan is a tile map, one tile one metre, written as text the way a game keeps it:

```blueprint
title Two rooms
map
#########
#...#,,,#
#...D,,,#
#...#,,,#
#########
end
zone , hatch 6 Back office
door D swing Office door
room 2,2 Shop
room 6,2 Office
```

`#` is wall and `.` is floor unless you say otherwise; a space is outside. Every other character on the map
needs one line saying what it is. Everything else is one fact per line, in any order, and a line starting
`//` is a comment. Words are case-insensitive. A point is `x,y` in tiles, 0,0 at the top left, the same
numbers the grid prints along the edges (and the game's `Vector2i`).

## Lines

### The sheet

| Line | Means |
|---|---|
| `title Halcyon Block` | the title block's name (also the download's file name) |
| `subtitle Bleedthrough, level 1` | the line under it |
| `drawn Rodin`, `date 2026-12-19`, `rev A`, `sheet L-01`, `scale 1:100` | title block fields, each optional |
| `north 30` | the north arrow, in degrees clockwise from up (or `n`, `e`, `ne`, `up`, `right`, ...); default up |
| `walls full`, `walls thin`, `walls 0.25` | wall thickness: the whole tile (the default, true to the game's collision), 0.3 m, or metres |
| `dims off` | no overall dimensions along the top and left |

### The map

`map`, then the rows, then `end` (or a blank line). Rows are kept exactly: no comments inside. Shorter rows
are padded with outside tiles. At most 120 tiles either way.

### What a character is

| Line | Draws |
|---|---|
| `wall X` | a wall tile (`#` already is) |
| `zone X [pattern] [colour] Label` | floor in a zone. Pattern: `plain` (default), `hatch`, `back`, `cross`, `dots`. Colour: 1 to 6, the theme's categories; zones take them in turn if you do not say |
| `fixture X Label` | something built in, like a counter or a desk: an outlined block, labelled when the label fits |
| `door X [kind] [lock] Label` | a door in a wall. Kind: `swing` (default, a leaf and its arc), `double`, `slide` (a leaf in the wall and a dashed open position), `open` (an opening). Lock: `keycard`, `pin`, `locked`, shown as a tag beside it |
| `mark X kind [solid] Label` | a game mark on a floor tile, numbered in the key. Kind: `spawn`, `exit`, `objective`, `item`, `npc`, `terminal`, `guard`, `patrol`, `camera`. `solid` records that it blocks walking (in the JSON) |

A mark or fixture stands in the zone most of its neighbours are in, so a guard on the lobby floor is lobby.
A swing door opens into the smaller of the two spaces it joins.

### On top, by point

| Line | Draws |
|---|---|
| `room 5,3 Vault` | the room's name at that tile, and the area of the space it is in (tiles of one zone joined up; walls and doors divide them) |
| `label 20,18 Alley` | a small note |
| `patrol 11,1 26,1 26,4 11,4 loop` | a route through tile centres with arrows; `loop` closes it. A first word that is not a point names it |
| `sight 22,8 w 10 110` | a guard's view: from a tile, facing a direction (compass word or degrees), so many metres, a field of view in degrees (default 90). Walls, closed doors (sliding or locked) and cover block it; desks and marks do not |
| `cover 18,2` or `cover 26,19 27,19` | cover on a tile or a block of tiles, which also blocks sight |
| `dim 13,9 15,9 0.6` | a dimension between two points on the grid lines (decimals allowed), offset that many metres to the left of the direction from the first point to the second (negative for the other side) |
| `at 15,19 exit Manhole` | a mark that is not on the map |

Caps: 20 KB of source; 200 rooms, labels and marks by point; 32 patrols of up to 200 points; 16 sight cones of
up to 40 m; 400 cover lines naming at most 2,000 tiles in all; 100 dimensions; 60 map characters; labels up to 80 characters. Actions have their
own, below.

## Actions: a plan that moves

Actors walk routes in a loop on the page, so a plan can be played and not only read: guards on patrol, the
player's planned path, an NPC's errand. A guard's or camera's cone sweeps with its heading and is ray-cast
against the walls, cover and closed doors at every moment; doors open and close at given times; and the
moments a guard sees the player are marked on the timeline. That is the question a heist plan has to answer:
does it work?

```
actor patrol guard speed 1.4 fov 90 range 7 route 11,1 26,1 wait 2 26,4 11,4 loop
actor player speed 2 path 13,19 13,9 14,7 wait 2 14,6 14,5 9,2
event 8 door K open
event 19 desk route 22,7 16,7 wait 3 22,8 turn w
```

| Line | Means |
|---|---|
| `actor NAME [kind] [speed S] [fov D] [range R] [start T] route ...` | an actor. Kind: `guard` (sees: 90°, 8 m, 1.4 m/s), `camera` (sees: 60°, 10 m, stays put), `player` (2 m/s, is the one who must not be seen), `npc` (1 m/s). Unsaid, the name decides (`player`, `camera2`) and anyone else is a guard. `start` holds it still for that many seconds first. `route` and `path` mean the same |
| route steps | points walked in straight lines between tile centres at the actor's speed; `wait S` stands still; `turn DIR` turns to face a direction (a compass word or degrees). Walking turns the actor to face the way it goes, at 270° a second. `loop` at the end walks back to the first point and starts again |
| `event T door X open` (or `close`) | at T seconds the door with map character X (every tile of it), or the door at x,y, opens or closes. A sliding or locked door starts closed, any other open |
| `event T NAME route ...` | at T seconds the actor leaves what it was doing and takes this route from wherever it is |
| `timeline S` | the loop's length in seconds. Unsaid, it is the shortest length, long enough for every route to finish once, at which every loop comes round exactly as the scene starts again, so the wrap has no jump (an actor on a loop may stand up to 5% plus a quarter of a second longer at its first point to line up). If no length up to 600 s does that, or the one you give does not, the loops are drawn as they are and jump at the wrap |

A route that walks through a wall is an error naming the tile, which catches a typo in a point before it
becomes a ghost walking through the vault.

On the page the drawing gets a bar: Play and Pause, a scrubber with red marks where the player is seen, the
time, a speed (0.5x to 4x) and a line saying who sees whom. The player is ringed in red while seen and the
guard's cone darkens. With the system's reduced-motion setting the scene starts paused. It only runs while it
is on screen. The full-screen view shows the still drawing.

On the still drawing, and in the DXF, each actor's route is drawn in its colour (dash-dot; dotted for a route an
event gives it later) with its number where it starts, and the key lists the actors and the events in order.
The level JSON has `actors`, `events` and `timeline` (`period`, `seamless`, the `seen` moments and every actor's
keyframes).

How it is worked out, so it can be trusted: the server turns each actor into keyframes, (time, x, y, heading)
with straight lines between them, over the whole loop. The same source always gives the same motion. Who sees
whom is decided on the server too, every 0.1 s (3,000 looks at most, so every 0.2 s in a 600 s scene): the player is seen when within the cone's range and angle with
no wall, cover or closed door on the straight line between them (the game's own `clear_line` rule). The page
interpolates the keyframes and casts the cones it draws with the same tile stepping. Nothing moves in the SVG
itself: the drawing stays a still, cleaned SVG, and the motion is data drawn over it.

An event after the end of the timeline is refused, not dropped.

Caps: 16 actors, 200 steps a route, 100 events, a loop of at most 600 s. Working out who sees whom is bounded
too, since it runs on the server for every new plan: at most 16 guard-and-player pairs (16 guards and a
player, or 4 and 4), at most 1.5 million ray steps in all, at most 20,000 keyframes across every actor, and
3 seconds for the whole of a plan's parsing, geometry and timeline. Going past one says which.

## Errors

A line the blueprint cannot read is reported with its number, counted from the first line of the block, and
what was expected, for example `line 12: the map uses "Q" at 3,4, and no line says what it is. Add one, like:
mark Q item Label, or zone Q Label`.

## Downloads

| Button | File | Holds |
|---|---|---|
| DXF | `halcyon-block.dxf` | DXF R12 in metres, y up, the map's bottom-left at 0,0. Layers: `WALL`, `DOOR` (leaves as lines, swings as arcs), `ZONE-<name>` (closed outlines: R12 has no hatch), `FIXTURE`, `GRID`, `TEXT`, `DIMS`, `GAME-MARK`, `GAME-PATROL`, `GAME-SIGHT`, `GAME-COVER`, `GAME-ACTOR` (actors' routes and starts), `TITLE` |
| Level JSON | `halcyon-block.json` | `rows`, `legend` (each character's kind, label and options), `doors`, `marks`, `rooms` (with areas), `patrols`, `sight`, `cover`, and with actions `actors` (kind, speed, sight, steps), `events` and `timeline` (`period`, `seamless`, `seen`, every actor's `keys`: time, x, y, heading) |
| ASCII map | `halcyon-block.txt` | the rows, nothing else |

`POST api/blueprint/export {"source": ..., "format": "dxf" | "json" | "map" | "gd"}` is the same thing for a
script; `gd` gives the rows as a GDScript `const MAP := [...]`.

### One blueprint as the drawing and the level (Bleedthrough)

The `map` block is the game's `const MAP` from `scripts/world.gd`, row for row, and the key lines say what the
game's own legend comment says. To change the level from the writer, edit the blueprint, then download
**ASCII map** (or `gd` from the endpoint) and paste the rows over `MAP`. To go the other way, paste `MAP`'s
rows into the `map` block. The JSON carries what the drawing worked out (rooms and their areas, doors and
their axes, patrol routes, sight cones, cover), which a game tool could read instead of the hand-placed
lists in `world.gd` (`_blockers`, the patrol order). That tool belongs in the game repository and does not
exist yet.

## Examples

A small shop with a back office, thin walls, a double door and a sliding door:

```blueprint
title Corner shop
walls thin
map
############
#....#,,,,,#
#....S,,,,,#
#....#,,,,,#
##DD########
end
zone . Shop floor
zone , back 4 Stockroom
door D double Front doors
door S slide Stockroom door
room 2,2 Shop
room 8,2 Stock
dim 0,5 12,5 -0.8
```

A guard post with a sight cone, a patrol and cover:

```blueprint
title Yard
north 45
map
##############
#............#
#....##......#
#....##......#
#............#
#.........g..#
##############
end
mark g guard Gate guard
sight 10,5 nw 9 80
patrol 1,1 12,1 12,4 1,4 loop
cover 3,4 4,4
```

The Halcyon block from Bleedthrough, the game's map as it is in `world.gd`:

```blueprint
title Halcyon Block
subtitle Bleedthrough · level 1 · the prototype heist
drawn Rodin
date 2026-12-19
rev A
sheet L-01

map
##############################
#,,,,,,,#,,1,,,,,,,,,,,,,,1,,#
#,,,X,,,P,,,,,,,,,,,,,,,,,,,,#
#,,,,,,,#,,,,,,,,,,,,,,,,,,,,#
#########,,1,,,,,,,,,,,,,,1,,#
#########,,,,,,,,,,,,,,,,,,,,#
##############K###############
#----------------------------#
#----------------=====g------#
#############--###############
#............................#
#............................#
#.######.............#######.#
#.#....#.............#.....#.#
#.#C.N.D.............D..L..#.#
#.#....#.............#.....#.#
#.######.............#######.#
#............................#
#......................T.....#
#.V..........S...............#
##############################
end

// what each character is
zone . Street
zone - dots 5 Lobby
zone , hatch 6 Restricted floor
fixture = Security desk
door D swing Shop door
door K slide keycard Keycard door
door P slide pin Vault door
mark S spawn Player start
mark V exit Getaway van
mark T terminal solid Alley terminal
mark N npc solid Noodle cook
mark C npc solid Night cleaner
mark L item solid Laundry lockers
mark X objective solid Prototype
mark g guard Desk guard
mark 1 patrol Patrol waypoint

// rooms, named where the label goes
room 5,3 Vault
room 18,3 Restricted floor
room 6,7 Lobby
room 4,13 Noodle bar
room 24,15 Wash 24
room 14,11 Street

// the game on top
patrol 11,1 26,1 26,4 11,4 loop
sight 22,8 w 10 110
cover 18,2
cover 22,3
cover 15,4
cover 26,19 27,19
dim 13,9 15,9 0.6
```

The same block with the heist planned on it: two guards, the cook, and the player's way in and out. Play it and
the scrubber shows the plan failing three times: at the keycard door, and twice on the way out. The scene loops
every 88.4 s, the first length at which the patrol and the cook both come round exactly; the run itself is over
at the van by 37 s.

```blueprint
title Halcyon Block · the heist
subtitle Bleedthrough · level 1 · the prototype heist
drawn Rodin
date 2026-12-19
rev A
sheet L-01

map
##############################
#,,,,,,,#,,1,,,,,,,,,,,,,,1,,#
#,,,X,,,P,,,,,,,,,,,,,,,,,,,,#
#,,,,,,,#,,,,,,,,,,,,,,,,,,,,#
#########,,1,,,,,,,,,,,,,,1,,#
#########,,,,,,,,,,,,,,,,,,,,#
##############K###############
#----------------------------#
#----------------=====g------#
#############--###############
#............................#
#............................#
#.######.............#######.#
#.#....#.............#.....#.#
#.#C.N.D.............D..L..#.#
#.#....#.............#.....#.#
#.######.............#######.#
#............................#
#......................T.....#
#.V..........S...............#
##############################
end

// what each character is
zone . Street
zone - dots 5 Lobby
zone , hatch 6 Restricted floor
fixture = Security desk
door D swing Shop door
door K slide keycard Keycard door
door P slide pin Vault door
mark S spawn Player start
mark V exit Getaway van
mark T terminal solid Alley terminal
mark N npc solid Noodle cook
mark C npc solid Night cleaner
mark L item solid Laundry lockers
mark X objective solid Prototype
mark g guard Desk guard
mark 1 patrol Patrol waypoint

// rooms, named where the label goes
room 5,3 Vault
room 18,3 Restricted floor
room 6,7 Lobby
room 4,13 Noodle bar
room 24,15 Wash 24
room 14,11 Street

// the plan: who moves, and when
cover 18,2
cover 22,3
cover 15,4
cover 26,19 27,19
actor patrol guard speed 1.4 fov 90 range 7 route 11,1 26,1 wait 2 26,4 11,4 loop
actor desk guard fov 110 range 10 route 22,8 turn w wait 5 turn s wait 3 turn nw wait 4 loop
actor cook npc speed 0.8 route 5,15 wait 3 6,15 wait 2 loop
actor player speed 2 path 13,19 13,10 13,9 14,7 wait 2 14,6 14,5 9,2 wait 3 8,2 5,2 wait 2 8,2 9,2 14,5 14,6 14,7 13,9 13,10 8,17 2,19
event 8 door K open
event 12 door K close
event 15 door P open
event 21 door K open
event 19 desk route 22,7 16,7 wait 3 22,8 turn w
```

## For whoever runs it

Blueprints draw with the Typst install the `typst` fence uses (`tools/typst_seed.py`) and inside the same
sandbox, with the same time and memory limits, SVG cleaner and cache (see docs/typst-figures.md). The parser
and the geometry are `backend/extensions/blueprint.py`; the sheet's look is `backend/extensions/typst/blueprint.typ`.
A change to either changes the cache key, so old drawings are not reused. The parse, the geometry and the
timeline run in the server's own process (only the drawing is sandboxed), so they have their own limits: a wall
clock for a plan's whole working out (a 504 past it), two plans at a time (a 503 when busy), the caps above (a
422 naming the one), at most 2 MB of plan handed to Typst, 1 MB of motion sent to the page and 4 MB in one download (a 120 x 120
checkerboard of walls is past it as DXF). Downloads are cached like drawings, and a cached one is served
without reading the plan again. Settings: `WRITER_BLUEPRINT_MAX_SOURCE` (20480), `WRITER_BLUEPRINT_TIMEOUT` (3 seconds),
`WRITER_BLUEPRINT_PARALLEL` (2). Like typst figures, the routes are not on the guest allowlist.
