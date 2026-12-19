"""```blueprint figures: the plan language and its refusals, the geometry (walls, doors, rooms, sight), the
exports (DXF, level JSON, map rows), the drawing through typst's sandbox and cache, and the endpoints.

    .venv/bin/python -m unittest tests.test_blueprint_figures

The drawing tests need the pinned typst and the platform's sandbox (python3 tools/typst_seed.py, bwrap or
sandbox-exec) and skip without them; everything else is plain Python and runs anywhere.
"""
import json
import math
import os
import re
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO / "backend"))
sys.path.insert(0, str(REPO / "tests"))

from test_auth import TOKEN, Server  # noqa: E402

try:
    import fastapi  # noqa: F401
    HAVE_APP = True
except ImportError:          # no fastapi on this interpreter
    HAVE_APP = False
bp = tf = None


def setUpModule():
    """The backend is imported when the tests run, not when they are collected: importing the extensions
    package reads settings from the environment once, and the lesson tests set theirs at collection."""
    global bp, tf
    if HAVE_APP:
        os.environ.setdefault("WRITER_STATE_DIR", tempfile.mkdtemp())
        from extensions import blueprint, typst_figures
        bp, tf = blueprint, typst_figures


NEEDS_APP = unittest.skipIf(not HAVE_APP, "needs the app's dependencies (run with .venv/bin/python)")
TYPST_MISSING = "needs the pinned typst and the sandbox (python3 tools/typst_seed.py; bwrap or sandbox-exec)"


def need_typst(test):
    if not HAVE_APP or tf.available() is not None:
        test.skipTest(TYPST_MISSING)


def doc_examples():
    text = (REPO / "docs" / "blueprint-figures.md").read_text()
    return re.findall(r"```blueprint\n(.*?)```", text, re.S)


HALCYON = next(e for e in doc_examples() if e.startswith("title Halcyon Block\n"))
HEIST = next(e for e in doc_examples() if e.startswith("title Halcyon Block · the heist\n"))
ROOM = "map\n#####\n#...#\n#...#\n#####\nend\n"


def items(source, style=None):
    out = bp.draw(bp.parse(source))["items"]
    return [i for i in out if style is None or i["s"] == style]


@NEEDS_APP
class ParseTest(unittest.TestCase):
    def refused(self, source, *needles):
        with self.assertRaises(bp.PlanError) as ctx:
            bp.parse(source)
        self.assertEqual(ctx.exception.status, 422)
        for n in needles:
            self.assertIn(n, ctx.exception.message)
        return ctx.exception.message

    def test_a_bare_map_needs_nothing_else(self):
        plan = bp.parse(ROOM)
        self.assertEqual((plan.width, plan.height), (5, 4))
        self.assertEqual(plan.kind(0, 0), "wall")
        self.assertEqual(plan.kind(1, 1), "zone")
        self.assertEqual(plan.kind(9, 9), "outside")

    def test_halcyon_reads_as_the_game_has_it(self):
        plan = bp.parse(HALCYON)
        self.assertEqual((plan.width, plan.height), (30, 21))
        self.assertEqual(plan.rows[6], "##############K###############")
        self.assertEqual((plan.keys["K"].door, plan.keys["K"].lock, plan.keys["K"].label), ("slide", "keycard", "Keycard door"))
        self.assertEqual((plan.keys["T"].mark, plan.keys["T"].solid), ("terminal", True))
        self.assertEqual(plan.patrols, [([(11, 1), (26, 1), (26, 4), (11, 4)], True, "")])
        self.assertEqual(plan.sights, [(22, 8, 270.0, 10.0, 110.0)])
        self.assertEqual(plan.fields, {"drawn": "Rodin", "date": "2026-12-19", "rev": "A", "sheet": "L-01"})

    def test_an_option_word_can_start_a_label(self):
        plan = bp.parse(ROOM + "door D slide keycard Keycard door\nzone , hatch 2 Hatch room\n")
        self.assertEqual(plan.keys["D"].label, "Keycard door")
        self.assertEqual((plan.keys[","].pattern, plan.keys[","].colour, plan.keys[","].label), ("hatch", 2, "Hatch room"))

    def test_points_may_have_spaces_and_brackets(self):
        plan = bp.parse(ROOM + "room (2, 1) Hall\nlabel 3 ,2 note\n")
        self.assertEqual(plan.rooms[0][:3], (2, 1, "Hall"))
        self.assertEqual(plan.labels[0], (3, 2, "note"))

    def test_an_unexplained_character_names_itself_its_tile_and_the_fix(self):
        self.refused("title x\nmap\n####\n#.Q#\n#.Z#\nend\n", "line 4:", '"Q" at 2,1', "'Z'", "mark Q item Label")

    def test_the_line_of_a_mistake_is_named(self):
        self.refused(ROOM + "door D\n", "line 7:", "a door needs a label", "door K slide keycard")
        self.refused(ROOM + "mark g wizard Gandalf\n", "line 7:", "spawn, exit")
        self.refused(ROOM + "frobnicate\n", "line 7:", '"frobnicate"', "title, subtitle")
        self.refused(ROOM + "room 0,0 Wall\n", "wall tile, not floor")
        self.refused(ROOM + "room 9,9 Out\n", "off the map", "5 wide and 4 tall")
        self.refused(ROOM + "room 1.5,1 Half\n", "not a tile")
        self.refused(ROOM + "sight 1,1 w far\n", "the range is a number")
        self.refused(ROOM + "patrol 1,1\n", "at least two points")
        self.refused(ROOM + "zone , A\nzone , B\n", "already given a meaning on line 7")
        self.refused("map\n#\t#\nend\n", "tab")

    def test_a_blueprint_needs_a_map(self):
        self.refused("title Nothing\n", "needs a map")
        self.refused("map\nend\n", "no rows")
        self.refused(ROOM + "map\n#\nend\n", "already a map")

    def test_every_count_is_capped(self):
        big = "map\n" + "\n".join(["." * (bp.MAX_SIDE + 1)] * 2) + "\nend\n"
        self.refused(big, f"at most {bp.MAX_SIDE}")
        many = ROOM + "".join(f"cover 1,1\n" for _ in range(bp.CAPS["cover"] + 1))
        self.refused(many, f"at most {bp.CAPS['cover']} cover")
        self.refused(ROOM + "label 1,1 " + "x" * (bp.MAX_TEXT + 1) + "\n", "over 80")
        self.refused(ROOM + "sight 1,1 n 500\n", "between 0.5 and 40")

    def test_size_and_emptiness(self):
        with self.assertRaises(tf.FigureError) as ctx:
            bp.check_source("x" * (bp.MAX_SOURCE + 1))
        self.assertEqual(ctx.exception.status, 413)
        with self.assertRaises(tf.FigureError) as ctx:
            bp.check_source(" \n")
        self.assertEqual(ctx.exception.status, 422)

    def test_comments_are_not_read_but_map_rows_are_kept_whole(self):
        plan = bp.parse("title Yard // draft\nsubtitle B // c\nmap\n#//#\nend\n// zone / Nothing\nzone / Slashes // a comment\n")
        self.assertEqual(plan.rows, ["#//#"])
        self.assertEqual(plan.keys["/"].label, "Slashes")
        self.assertEqual((plan.title, plan.subtitle), ("Yard", "B"))


@NEEDS_APP
class GeometryTest(unittest.TestCase):
    def test_rooms_are_measured_per_zone_and_split_by_walls_and_doors(self):
        plan = bp.parse(HALCYON)
        rid, areas = bp.regions(plan, bp.zones(plan))
        area = lambda x, y: areas[rid[y][x]]
        self.assertEqual(area(4, 2), 21)          # the vault, behind the PIN door
        self.assertEqual(area(18, 3), 100)        # the restricted floor, patrol points included
        self.assertEqual(area(6, 7), 58)          # the lobby with its two-tile gap
        self.assertEqual(area(4, 13), 12)         # the noodle bar, behind its shop door
        self.assertEqual(area(14, 11), 215)

    def test_a_mark_stands_in_its_neighbours_zone(self):
        plan = bp.parse(HALCYON)
        zone = bp.zones(plan)
        self.assertEqual(zone[8][22], "-")        # the desk guard is in the lobby
        self.assertEqual(zone[1][11], ",")        # a patrol point is on the restricted floor
        self.assertIsNone(zone[6][14])            # a door is in no zone

    def test_a_full_wall_room_has_one_outline_square(self):
        edges = items(ROOM, "wall-edge")
        lengths = sorted(round(((e["a"][0] - e["b"][0]) ** 2 + (e["a"][1] - e["b"][1]) ** 2) ** .5, 3) for e in edges)
        self.assertEqual(lengths, [2, 2, 3, 3, 4, 4, 5, 5])      # outside 5x4, inside 3x2, merged along each side

    def test_thin_walls_are_their_thickness(self):
        fills = items("walls 0.2\nmap\n###\nend\n", "wall")
        self.assertEqual(len(fills), 1)
        self.assertAlmostEqual(fills[0]["h"], 0.2)
        self.assertAlmostEqual(fills[0]["y"], 0.4)

    def test_a_swing_door_opens_into_the_smaller_room(self):
        src = "map\n#####\n#.D.#\n#####\nend\ndoor D Door\n"
        leaf = [i for i in items(src, "door-leaf") if i["k"] == "seg"][0]
        arc = items(src, "door-arc")[0]
        self.assertEqual(leaf["a"][1], leaf["b"][1])             # square to the wall, which runs north-south
        self.assertAlmostEqual(abs(leaf["a"][0] - leaf["b"][0]), 1)
        self.assertEqual(arc["arc"][2], 1)
        big = "map\n######\n#.D..#\n######\nend\ndoor D Door\n"
        leaf = [i for i in items(big, "door-leaf") if i["k"] == "seg"][0]
        self.assertEqual(sorted((leaf["a"][0], leaf["b"][0])), [1.0, 2.0])   # hinged on the west face, into the 1-tile room

    def test_door_kinds_draw_what_they_are(self):
        base = "map\n#####\n#.D.#\n#####\nend\n"
        self.assertEqual(len(items(base + "door D double Doors\n", "door-arc")), 2)
        self.assertEqual(len(items(base + "door D slide Doors\n", "door-ghost")), 1)
        self.assertEqual(len(items(base + "door D open Gap\n", "door-arc")) + len(items(base + "door D open Gap\n", "door-leaf")), 0)
        tags = [i["t"] for i in items(base + "door D slide pin Vault\n", "lock")]
        self.assertEqual(tags, ["PIN"])

    def test_the_drawing_has_every_part_of_a_sheet(self):
        d = bp.draw(bp.parse(HALCYON))
        styles = {i["s"] for i in d["items"]}
        for s in ("zone", "grid", "grid-major", "grid-label", "wall", "wall-edge", "door-leaf", "door-arc", "door-ghost",
                  "fixture", "room", "dim", "dim-text", "cover", "sight", "patrol", "patrol-arrow", "mark", "lock"):
            self.assertIn(s, styles)
        self.assertEqual([f[0] for f in d["fields"]], ["GRID", "SIZE", "DRAWN", "DATE", "REV", "SHEET"])
        kinds = [e["kind"] for e in d["legend"]]
        self.assertEqual(kinds[:4], ["zone", "zone", "zone", "wall"])
        self.assertEqual([e["n"] for e in d["legend"] if e["kind"] == "mark"], [1, 2, 3, 4, 5, 6, 7, 8, ""])
        x0, y0, x1, y1 = d["view"]
        self.assertTrue(x0 < -2 and y0 < -2 and x1 > 30 and y1 > 21)

    def test_rooms_carry_their_area(self):
        rooms = {i["t"]: i["sub"] for i in items(HALCYON, "room")}
        self.assertEqual(rooms["VAULT"], "21 m²")
        self.assertEqual(rooms["WASH 24"], "15 m²")


@NEEDS_APP
class SightTest(unittest.TestCase):
    def test_a_ray_stops_at_the_first_wall(self):
        plan = bp.parse("map\n#######\n#.....#\n#######\nend\n")
        blocked = bp._blocked(plan, set())
        self.assertAlmostEqual(bp._cast(1.5, 1.5, 1, 0, 20, blocked), 4.5)
        self.assertAlmostEqual(bp._cast(1.5, 1.5, 1, 0, 2, blocked), 2)
        self.assertAlmostEqual(bp._cast(1.5, 1.5, 0, -1, 20, blocked), 0.5)

    def test_walls_cover_and_closed_doors_block_but_desks_and_marks_do_not(self):
        row = "map\n#########\n#g.=.K..#\n#########\nend\nmark g guard G\nfixture = Desk\ndoor K slide Door\n"
        plan = bp.parse(row)
        self.assertAlmostEqual(bp._cast(1.5, 1.5, 1, 0, 20, bp._blocked(plan, set())), 3.5)      # through the desk, stopped by the door
        self.assertAlmostEqual(bp._cast(1.5, 1.5, 1, 0, 20, bp._blocked(plan, {(2, 1)})), 0.5)   # cover right in front
        swing = bp.parse(row.replace("door K slide Door", "door K Door"))
        self.assertAlmostEqual(bp._cast(1.5, 1.5, 1, 0, 20, bp._blocked(swing, set())), 6.5)     # an open swing door does not

    def test_a_cone_is_cut_by_a_pillar(self):
        src = "map\n#########\n#.......#\n#...#...#\n#.......#\n#########\nend\n"
        plan = bp.parse(src)
        cone = bp.sight(plan, 1, 2, 90, 10, 60, bp._blocked(plan, set()))
        reach = {round(p[1], 1): p[0] for p in cone[1:] if abs(p[1] - 2.5) < 0.01}
        self.assertEqual(reach, {2.5: 4.0})                       # the ray straight east stops at the pillar's face
        self.assertEqual(cone[0], (1.5, 2.5))                     # a cone starts at the eye
        full = bp.sight(plan, 1, 2, 0, 3, 360, bp._blocked(plan, set()))
        self.assertNotIn((1.5, 2.5), full)                        # all round: no eye vertex

    def test_the_halcyon_desk_guard_sees_the_lobby(self):
        cone = items(HALCYON, "sight")[0]["p"]
        self.assertLess(min(p[0] for p in cone), 13)              # west along the lobby, past the desk
        self.assertTrue(all(7 <= p[1] <= 9.01 or p[0] >= 13 for p in cone[1:]))   # walls hold it to the lobby, but the gap


@NEEDS_APP
class ExportTest(unittest.TestCase):
    def pairs(self, text):
        lines = text.split("\n")[:-1]
        self.assertEqual(len(lines) % 2, 0)
        return [(int(lines[i]), lines[i + 1]) for i in range(0, len(lines), 2)]

    def test_dxf_is_well_formed_r12_with_layers(self):
        text, media, name = bp.export(HALCYON, "dxf")
        self.assertEqual((media, name), ("application/dxf", "halcyon-block.dxf"))
        pairs = self.pairs(text)
        self.assertEqual(pairs[-1], (0, "EOF"))
        self.assertIn((1, "AC1009"), pairs)
        sections = [v for c, v in pairs if c == 0 and v in ("SECTION", "ENDSEC")]
        self.assertEqual(sections, ["SECTION", "ENDSEC"] * 3)
        layers = {pairs[i + 1][1] for i, p in enumerate(pairs) if p == (0, "LAYER")}
        for want in ("WALL", "DOOR", "GRID", "DIMS", "GAME-PATROL", "GAME-SIGHT", "ZONE-RESTRICTED-FLOOR", "TITLE"):
            self.assertIn(want, layers)
        used = {v for c, v in pairs if c == 8}
        self.assertLessEqual(used, layers)
        self.assertEqual(sum(1 for p in pairs if p == (0, "ARC")), 2)                 # the two shop doors
        self.assertEqual(sum(1 for p in pairs if p == (0, "POLYLINE")), sum(1 for p in pairs if p == (0, "SEQEND")))
        self.assertNotIn("²", text)
        self.assertIn("\\U+00B2", text)

    def test_dxf_is_the_right_way_up(self):
        text, _, _ = bp.export("map\n###\n#.#\n###\nend\nroom 1,1 Up\n", "dxf")
        pairs = self.pairs(text)
        i = pairs.index((1, "UP"))
        y = [v for c, v in pairs[pairs.index((0, "TEXT"), i - 12):i] if c == 20]
        self.assertEqual(float(y[0]), 1.5)                         # tile row 1 of 3 is 1.5 m up from the bottom

    def test_dxf_arcs_sweep_the_quarter_the_drawing_shows(self):
        text, _, _ = bp.export("map\n#####\n#.D.#\n#####\nend\ndoor D Door\n", "dxf")
        pairs = self.pairs(text)
        i = pairs.index((0, "ARC"))
        a0, a1 = (float(v) for c, v in pairs[i:i + 12] if c in (50, 51))
        self.assertAlmostEqual((a1 - a0) % 360, 90)

    def test_level_json_and_the_map_rows(self):
        text, media, name = bp.export(HALCYON, "json")
        level = json.loads(text)
        self.assertEqual(name, "halcyon-block.json")
        self.assertEqual((level["width"], level["height"], level["tile_m"]), (30, 21, 1))
        self.assertEqual(level["rows"][9], "#############--###############")
        self.assertEqual(level["legend"]["K"], {"kind": "door", "label": "Keycard door", "door": "slide", "lock": "keycard"})
        self.assertEqual({r["name"]: r["area_m2"] for r in level["rooms"]}["Vault"], 21)
        self.assertEqual(level["patrols"][0]["points"], [[11, 1], [26, 1], [26, 4], [11, 4]])
        self.assertEqual(len([m for m in level["marks"] if m["char"] == "1"]), 4)
        rows, _, _ = bp.export(HALCYON, "map")
        self.assertEqual(rows.splitlines(), bp.parse(HALCYON).rows)
        gd, _, _ = bp.export(HALCYON, "gd")
        self.assertIn('const MAP := [\n\t"##############################",', gd)

    def test_an_unknown_format_is_a_400(self):
        with self.assertRaises(tf.FigureError) as ctx:
            bp.export(HALCYON, "pdf")
        self.assertEqual(ctx.exception.status, 400)


HALL = "map\n#########\n#.......#\n#.......#\n#.......#\n#########\nend\n"


@NEEDS_APP
class TimelineTest(unittest.TestCase):
    """The timeline maths: where an actor is at time t, how turns and waits take time, loops that wrap, cones
    cut by walls and doors, and when the player is seen."""
    def keys(self, source, name):
        return bp.timeline(bp.parse(source))["actors"][name]

    def assertAt(self, keys, t, want, places=3):
        got = bp.position(keys, t)
        for g, w in zip(got, want):
            self.assertAlmostEqual(g, w, places, f"at {t}: {got} != {want}")

    def test_position_at_time_t_walks_straight_at_the_speed(self):
        keys = self.keys(HALL + "actor g guard speed 2 route 1,1 5,1\n", "g")
        self.assertAt(keys, 0, (1.5, 1.5, 90))
        self.assertAt(keys, 1, (3.5, 1.5, 90))
        self.assertAt(keys, 2, (5.5, 1.5, 90))
        self.assertAt(keys, 99, (5.5, 1.5, 90))            # after the end it stays
        self.assertAt(keys, -1, (1.5, 1.5, 90))

    def test_turns_and_waits_take_time(self):
        keys = self.keys(HALL + "actor g guard speed 2 route 1,1 wait 2 5,1 5,3 turn w wait 1\n", "g")
        self.assertAt(keys, 2, (1.5, 1.5, 90))             # waiting
        self.assertAt(keys, 4, (5.5, 1.5, 90))             # walked 4 m at 2 m/s
        turn = 90 / bp.TURN_RATE
        self.assertAt(keys, 4 + turn / 2, (5.5, 1.5, 135))  # turning on the spot, halfway
        self.assertAt(keys, 4 + turn + 0.5, (5.5, 2.5, 180))
        self.assertAt(keys, 5 + turn + turn / 2, (5.5, 3.5, 225))
        self.assertAlmostEqual(keys[-1][0], 5 + 2 * turn + 1)

    def test_a_heading_turns_the_short_way(self):
        keys = [(0, 0, 0, 350), (1, 0, 0, 10)]
        self.assertAlmostEqual(bp.position(keys, 0.5)[2], 0)
        keys = [(0, 0, 0, 10), (1, 0, 0, 350)]
        self.assertAlmostEqual(bp.position(keys, 0.25)[2], 5)

    def test_a_loop_wraps_and_repeats_exactly(self):
        # a 5.33 s round, and a player whose walk needs 13 s: three rounds, each standing a moment longer, make 16 s
        plan = bp.parse(HALL + "actor g guard speed 1 route 1,1 3,1 loop\nactor player speed 0.5 path 1,3 7,3\n")
        tl = bp.timeline(plan)
        cycle = 2 + 180 / bp.TURN_RATE + 2 + 180 / bp.TURN_RATE
        self.assertEqual(tl["period"], 16.0)
        round_ = tl["period"] / 3
        self.assertLess(round_ - cycle, 0.01)
        keys = tl["actors"]["g"]
        self.assertGreaterEqual(keys[-1][0], tl["period"])  # the keyframes run the whole scene
        for t in (0.3, 1.0, 2.2, 3.9, 5.0):
            self.assertAt(keys, t, bp.position(keys, t + round_))
            self.assertAt(keys, t, bp.position(keys, t + 2 * round_))
        self.assertAt(keys, 2 + 180 / bp.TURN_RATE + 1, (2.5, 1.5, 270))   # on the way back
        self.assertAt(keys, tl["period"], bp.position(keys, 0))            # and the wrap does not jump

    def test_a_still_loop_does_not_spin_forever(self):
        keys = self.keys(HALL + "actor c camera route 3,2 loop\nactor player path 1,1 2,1\n", "c")
        self.assertLessEqual(len(keys), 3)
        cam = self.keys(HALL + "actor cam camera route 3,2 turn n wait 1 turn e wait 1 loop\nactor player path 1,1 2,1\n", "cam")
        self.assertGreater(len(cam), 6)
        self.assertAt(cam, 0.5, (3.5, 2.5, 0))

    def test_the_timeline_is_deterministic(self):
        a = bp.timeline(bp.parse(HEIST))
        b = bp.timeline(bp.parse(HEIST))
        self.assertEqual(a, b)
        self.assertEqual(json.dumps(bp.level(bp.parse(HEIST))), json.dumps(bp.level(bp.parse(HEIST))))

    def test_events_open_doors_and_send_actors_elsewhere(self):
        plan = bp.parse("map\n#######\n#..K..#\n#######\nend\ndoor K slide keycard Gate\n"
                        "actor g guard speed 1 route 1,1 wait 10\nevent 2 door K open\nevent 4 door 3,1 close\n"
                        "event 3 g route 5,1\n")
        tl = bp.timeline(plan)
        state = tl["doors"][(3, 1)]
        self.assertEqual([bp.is_open(state, t) for t in (0, 2.5, 4.5)], [False, True, False])
        keys = tl["actors"]["g"]
        self.assertAt(keys, 3, (1.5, 1.5, 0))
        self.assertAlmostEqual(bp.position(keys, 3 + 90 / bp.TURN_RATE + 1)[0], 2.5)
        self.assertAlmostEqual(bp.position(keys, 99)[0], 5.5)

    def test_cones_are_cut_by_walls_cover_and_closed_doors(self):
        src = ("map\n#########\n#.......#\n#...#...#\n#...D...#\n#########\nend\ndoor D slide Door\n"
               "actor g guard fov 90 range 8 route 1,3 turn e wait 9\nactor player speed 0.5 path 7,3 7,1\nevent 1 door D open\n")
        plan = bp.parse(src)
        tl = bp.timeline(plan)
        doors = tl["doors"]
        g, w, p = tl["actors"]["g"], plan.actors[0], tl["actors"]["player"]
        sees = lambda t, cover=frozenset(): bp.sees(plan, g, w, p, t, doors, set(cover))
        self.assertFalse(sees(0.5))                          # the door is shut
        self.assertTrue(sees(1.05))                          # open, and the player has hardly moved
        self.assertFalse(sees(1.05, {(5, 3)}))               # cover in between
        far = bp.parse(src.replace("range 8", "range 3"))
        self.assertFalse(bp.sees(far, g, far.actors[0], p, 1.05, doors, set()))     # out of range
        self.assertFalse(sees(2.4))                          # walked up behind the wall over the door
        # the wall above the door hides the top row
        self.assertFalse(bp.sees(plan, [(0, 1.5, 3.5, 45)], w, [(0, 6.5, 1.5, 0)], 0, doors, set()))

    def test_when_the_player_is_seen(self):
        # the guard faces east from 1,2; the player walks east along the row above at 1 m/s
        src = HALL + "actor g guard fov 90 range 5 route 1,2 turn e wait 30\nactor player speed 1 path 1,1 7,1\n"
        seen = bp.timeline(bp.parse(src))["seen"]
        self.assertEqual(seen, [{"by": "g", "who": "player", "from": 1.0, "to": 4.8}])   # into the cone at 45°; at 4.9 s it is 5.001 m off
        wide = bp.timeline(bp.parse(src.replace("fov 90", "fov 180")))["seen"]
        self.assertEqual(wide[0]["from"], 0.0)                # a 180° view: straight north of the guard is on its edge

    def test_the_heist_fails_where_the_docs_say(self):
        seen = bp.timeline(bp.parse(HEIST))["seen"]
        self.assertEqual([(s["by"], s["who"]) for s in seen], [("desk", "player"), ("patrol", "player"), ("desk", "player")])
        self.assertLess(seen[0]["from"], 12)                  # at the keycard door, on the way in
        self.assertGreater(seen[1]["from"], 18)               # and twice on the way out

    def test_the_language_refuses_what_it_cannot_do(self):
        refused = ParseTest.refused
        refused(self, HALL + "actor g route 1,1 9,1\n", "off the map")
        refused(self, "map\n#####\n#.#.#\n#####\nend\nactor g route 1,1 3,1\n", "through the wall at 2,1")
        refused(self, HALL + "actor c camera route 1,1 3,1\n", "camera stays on one point")
        refused(self, HALL + "actor g speed fast route 1,1\n", "speed (m/s) is a number")
        refused(self, HALL + "actor g route 1,1\nactor g route 2,2\n", 'already an actor called "g"')
        refused(self, HALL + "actor g fly 3 route 1,1\n", '"fly" is not an actor option')
        refused(self, HALL + "actor route 1,1\n", "needs a name first")
        refused(self, HALL + "event 3 ghost route 1,1\n", '"ghost" is not an actor')
        refused(self, HALL + "event 3 door Q open\n", "not a door on the map")
        refused(self, HALL + "timeline 9000\n", "between 1 and 600")
        refused(self, HALL + "".join(f"actor a{i} route 1,1\n" for i in range(bp.CAPS["actor"] + 1)), "at most 16 actors")
        refused(self, HALL + "actor g route 1,1\n" + "event 1 g route 2,2\n" * (bp.CAPS["event"] + 1), "at most 100 events")
        refused(self, HALL + "actor g route " + " ".join(["1,1"] * (bp.CAPS["point"] + 1)) + "\n", "at most 200 steps")

    def test_loops_line_up_with_the_scene(self):
        # the camera's round is 3.33 s; the scene is the first length past 4 s that fits whole rounds
        src = "map\n#####\n#...#\n#####\nend\nactor cam camera route 2,1 turn w wait 1 turn e wait 1 loop\nactor player route 1,1\n"
        tl = bp.timeline(bp.parse(src))
        self.assertTrue(tl["seamless"])
        self.assertEqual(tl["period"], 6.7)
        cam = tl["actors"]["cam"]
        for a, b in zip(bp.position(cam, 0), bp.position(cam, tl["period"])):
            self.assertAlmostEqual(a, b, 3)
        heist = bp.timeline(bp.parse(HEIST))
        self.assertTrue(heist["seamless"])
        for name in ("patrol", "cook"):                     # the loops that run to the end (the desk guard is sent off)
            for a, b in zip(bp.position(heist["actors"][name], 0), bp.position(heist["actors"][name], heist["period"])):
                self.assertAlmostEqual(a, b, 3, name)

    def test_a_loop_stands_at_most_a_little_longer_to_line_up(self):
        src = HALL + "actor g guard speed 1 route 1,1 3,1 loop\nactor player path 1,3 2,3\n"
        tl = bp.timeline(bp.parse(src))
        cycle = 4 + 2 * 180 / bp.TURN_RATE
        rounds = round(tl["period"] / cycle)
        self.assertLessEqual(tl["period"] / rounds, cycle * bp.LOOP_STRETCH + bp.LOOP_SLACK)
        self.assertGreaterEqual(tl["period"] / rounds, cycle - 1e-6)

    def test_a_timeline_said_is_kept_and_says_when_loops_jump(self):
        src = HALL + "timeline 10\nactor g guard speed 1 route 1,1 3,1 loop\nactor player path 1,3 2,3\n"
        tl = bp.timeline(bp.parse(src))
        self.assertEqual((tl["period"], tl["seamless"]), (10, False))      # 5.33 s rounds: 10 s fits neither 1 nor 2
        tl = bp.timeline(bp.parse(src.replace("timeline 10", "timeline 10.7")))
        self.assertEqual((tl["period"], tl["seamless"]), (10.7, True))     # 2 rounds, each standing 0.02 s longer

    def test_an_event_after_the_timeline_is_refused(self):
        with self.assertRaises(bp.PlanError) as ctx:
            bp.timeline(bp.parse(HALL + "timeline 10\nactor g route 1,1 3,1\nevent 12 g route 1,1\n"))
        self.assertIn("line 10: this event is at 12 s, after the timeline ends at 10 s", ctx.exception.message)

    def test_watcher_and_player_pairs_are_capped(self):
        many = HALL + "".join(f"actor g{i} route 1,1\n" for i in range(5)) + "".join(f"actor player{i} path 2,2\n" for i in range(4))
        ParseTest.refused(self, many, "5 guards and cameras watching 4 players is 20 pairs", f"at most {bp.MAX_PAIRS}")
        bp.parse(HALL + "".join(f"actor g{i} route 1,1\n" for i in range(4)) + "".join(f"actor player{i} path 2,2\n" for i in range(4)))
        bp.parse(HALL + "".join(f"actor g{i} route 1,1\n" for i in range(15)) + "actor player path 2,2\n")

    def test_keyframes_are_capped_across_all_actors(self):
        src = HALL + "timeline 600\n" + "".join(f"actor c{i} camera route {1 + i % 7},1 wait 0.031 loop\n" for i in range(16))
        with self.assertRaises(bp.PlanError) as ctx:
            bp.timeline(bp.parse(src))
        self.assertIn(f"over {bp.MAX_KEYS} moves between them", ctx.exception.message)


def worst_case(doors: bool) -> str:
    """The most who-sees-whom work the caps allow: 16 pairs (4 guards, 4 players), everyone moving for
    600 s, cones all round to 40 m, on a 60 x 40 map that is either open (nothing stops a ray) or all door
    tiles that 100 events open and shut."""
    rows = ["D" * 60 if doors else "." * 60 for _ in range(40)]
    src = "timeline 600\ndoor D open Gap\nmap\n" + "\n".join(rows) + "\nend\n"
    src += "".join(f"actor g{i} guard speed 3 fov 360 range 40 route {i * 9},{i} {i * 9 + 30},{i + 30} loop\n" for i in range(4))
    src += "".join(f"actor player{i} player speed 3 route {59 - i * 9},39 {29 - i * 9},{9 + i} loop\n" for i in range(4))
    if doors:
        src += "".join(f"event {i * 5.9 + 0.05:.2f} door D {'open' if i % 2 else 'close'}\n" for i in range(100))
    return src


@NEEDS_APP
class WorkLimitTest(unittest.TestCase):
    """The parse, geometry and timeline run outside typst's sandbox, so they are bounded here: the worst
    case the caps allow ends (or is refused) quickly, through the same path a render takes."""
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        p = mock.patch.object(tf, "CACHE_DIR", Path(self.tmp.name))
        p.start()
        self.addCleanup(p.stop)
        self.addCleanup(self.tmp.cleanup)

    def timed(self, fn):
        """(result or the FigureError, CPU seconds). CPU time is the work done, whatever else the machine is
        doing; wall time is held by the deadline, which test_past_the_deadline_is_a_504 checks."""
        started, wall = time.process_time(), time.monotonic()
        try:
            out = fn()
        except tf.FigureError as exc:
            out = exc
        self.assertLess(time.monotonic() - wall, bp.WORK_SECONDS * 2 + 2)
        return out, time.process_time() - started

    def test_the_worst_case_with_doors_finishes_in_about_a_second(self):
        out, took = self.timed(lambda: bp.motion(worst_case(doors=True), "light"))
        self.assertLess(took, 2.0)
        self.assertIsInstance(out, dict, getattr(out, "message", ""))
        self.assertTrue(out["seen"])
        self.assertLess(len(json.dumps(out)), bp.MAX_MOTION)
        self.assertEqual(len(out["changes"]), 1)                # 2,400 door tiles share one list of 100 changes

    def test_the_worst_case_in_the_open_finishes_too(self):
        out, took = self.timed(lambda: bp.motion(worst_case(doors=False), "light"))
        self.assertLess(took, 2.0)
        self.assertIsInstance(out, dict, getattr(out, "message", ""))

    def test_past_the_ray_step_budget_is_a_422_that_says_so(self):
        with mock.patch.object(bp, "SEEN_BUDGET", 20000):
            out, took = self.timed(lambda: bp.motion(worst_case(doors=False), "light"))
        self.assertIsInstance(out, tf.FigureError)
        self.assertEqual(out.status, 422)
        self.assertIn("more than 20,000 ray steps", out.message)

    def test_the_json_export_is_bounded_and_cached(self):
        out, took = self.timed(lambda: bp.export(worst_case(doors=True), "json"))
        self.assertLess(took, 2.5)
        self.assertIsInstance(out, tuple)
        with mock.patch.object(bp, "level", side_effect=AssertionError("worked out again")):
            again, took = self.timed(lambda: bp.export(worst_case(doors=True), "json"))
        self.assertEqual(again, out)
        self.assertLess(took, 0.5)

    def test_past_the_deadline_is_a_504(self):
        marks = "mark m item Thing\nmap\n" + "\n".join(["m" * 120] * 119 + ["m" * 119 + "."]) + "\nend\n"
        with mock.patch.object(bp, "WORK_SECONDS", 0.05):
            out, took = self.timed(lambda: bp.render(marks, "light"))
        self.assertIsInstance(out, tf.FigureError)
        self.assertEqual(out.status, 504)
        self.assertLess(took, 1.0)

    def test_the_largest_map_of_marks_is_cheap_to_zone(self):
        plan = bp.parse("mark m item Thing\nmap\n" + "\n".join(["m" * 120] * 119 + ["m" * 119 + "."]) + "\nend\n")
        out, took = self.timed(lambda: bp.zones(plan))
        self.assertLess(took, 1.0)
        self.assertTrue(all(z == "." for row in out for z in row))

    def test_busy_is_a_503(self):
        held = threading.BoundedSemaphore(1)
        held.acquire()
        with mock.patch.object(bp, "_work_slots", held), mock.patch.object(bp, "WORK_SECONDS", 0.05):
            out, _ = self.timed(lambda: bp.export(ROOM, "dxf"))
        self.assertEqual(out.status, 503)

    def test_the_output_caps(self):
        with mock.patch.object(bp, "MAX_MOTION", 1000):
            out, _ = self.timed(lambda: bp.motion(HEIST, "light"))
        self.assertEqual(out.status, 422)
        self.assertIn("motion is too large", out.message)
        self.assertEqual(list(Path(self.tmp.name).glob("*-motion.svg")), [], "refused motion is not cached")
        with mock.patch.object(bp, "MAX_PLAN_JSON", 1000), mock.patch.object(tf, "compile_files") as compile_files:
            out, _ = self.timed(lambda: bp.render(HEIST, "light"))
        self.assertEqual(out.status, 422)
        self.assertIn("too many parts", out.message)
        compile_files.assert_not_called()

    def test_the_most_cover_lines_are_refused_before_they_cost_anything(self):
        import tracemalloc
        whole = "map\n" + "\n".join(["." * 120] + ["."] * 119) + "\nend\n"      # 120 x 120, short rows padded
        tracemalloc.start()
        out, took = self.timed(lambda: bp.render(whole + "cover 0,0 119,119\n" * bp.CAPS["cover"], "light"))
        peak = tracemalloc.get_traced_memory()[1]
        tracemalloc.stop()
        self.assertIsInstance(out, tf.FigureError)
        self.assertIn("line 123: this cover is 14400 tiles", out.message)
        self.assertLess(took, 0.5)
        self.assertLess(peak, 20 * 1024 * 1024)

    def test_overlapping_cover_is_counted_once_and_drawn_as_blocks(self):
        import tracemalloc
        whole = "map\n" + "\n".join(["." * 120] + ["."] * 119) + "\nend\n"
        # 400 lines, each a slightly different block of about 1,900 tiles over the same ground: the most
        # listing the cap allows, since a line repeated exactly is skipped
        src = whole + "".join(f"cover {i % 3},{i % 4} {43 - i % 2},{43 - i % 5}\n" for i in range(bp.CAPS["cover"]))
        out, took = self.timed(lambda: bp.draw(bp.parse(src)))
        self.assertLess(took, 2.0)
        tracemalloc.start()
        bp.draw(bp.parse(src))
        peak = tracemalloc.get_traced_memory()[1]
        tracemalloc.stop()
        self.assertLess(peak, 60 * 1024 * 1024)
        self.assertLessEqual(len([i for i in out["items"] if i["s"] == "cover"]), 4)
        self.assertEqual(len(bp.parse(whole + "cover 0,0 43,44\n" * 400).cover_tiles), 1980)
        out, _ = self.timed(lambda: bp.parse(whole + "cover 0,0 39,39\ncover 50,50 89,89\n"))
        self.assertIsInstance(out, tf.FigureError)
        self.assertIn("line 124: the cover lines so far name 3200 tiles; at most 2000", out.message)

    def test_a_download_past_its_cap_is_refused(self):
        checker = "map\n" + "\n".join("".join("#" if (x + y) % 2 else "." for x in range(120)) for y in range(120)) + "\nend\n"
        out, _ = self.timed(lambda: bp.export(checker, "dxf"))
        self.assertIsInstance(out, tf.FigureError)
        self.assertEqual(out.status, 422)
        self.assertIn("at most 4 MB", out.message)
        self.assertEqual(list(Path(self.tmp.name).glob("bpx-*")), [], "a refused download is not cached")

    def test_a_cached_download_is_served_without_reading_the_plan(self):
        first = bp.export(HEIST, "dxf")
        with mock.patch.object(bp, "parse", side_effect=AssertionError("read again")):
            self.assertEqual(bp.export(HEIST, "dxf"), first)
        self.assertEqual(first[2], "halcyon-block-the-heist.dxf")

    def test_remembered_errors_are_trimmed(self):
        tf._errors.clear()
        with mock.patch.object(tf, "compile_files", side_effect=tf.FigureError(422, "no")):
            for i in range(tf.ERROR_ENTRIES + 20):
                with self.assertRaises(tf.FigureError):
                    bp.render(ROOM + f"label 1,1 n{i}\n", "light")
        self.assertEqual(len(tf._errors), tf.ERROR_ENTRIES)
        tf._errors.clear()


@NEEDS_APP
class TimelineMoreTest(unittest.TestCase):
    def test_actors_are_on_the_still_drawing_and_in_the_exports(self):
        d = bp.draw(bp.parse(HEIST))
        routes = [i for i in d["items"] if i["s"] == "route"]
        self.assertEqual(len(routes), 4 - 1)                  # the desk guard's own route is one point; its later route is drawn
        self.assertEqual(len([i for i in d["items"] if i["s"] == "route-later"]), 1)
        labels = [e["label"] for e in d["legend"]]
        self.assertIn("player: player, 2 m/s", labels)
        self.assertIn("8 s: Keycard door opens", labels)
        level = bp.level(bp.parse(HEIST))
        self.assertEqual([a["name"] for a in level["actors"]], ["patrol", "desk", "cook", "player"])
        self.assertEqual(level["timeline"]["seen"], bp.timeline(bp.parse(HEIST))["seen"])
        text, _, _ = bp.export(HEIST, "dxf")
        self.assertIn("GAME-ACTOR", text)

    def test_the_page_gets_motion_only_when_there_are_actors(self):
        self.assertIsNone(bp.timeline(bp.parse(HALCYON)))
        with tempfile.TemporaryDirectory() as d, mock.patch.object(tf, "CACHE_DIR", Path(d)):
            self.assertIsNone(bp.motion(HALCYON, "light"))
            m = bp.motion(HEIST, "dark")
            self.assertEqual(m, bp.motion(HEIST, "dark"))    # the second comes from the cache
            self.assertEqual(len(list(Path(d).glob("*-motion.svg"))), 2)
        self.assertEqual(m["origin"], [bp.SHEET_ORIGIN] * 2)
        self.assertEqual(m["grid"][0], "#" * 30)
        self.assertEqual(m["grid"][19][26:28], "##")         # the dumpster is cover
        self.assertEqual(m["colours"]["6"], tf.themes()["dark"]["dia-6"][:7])
        k = next(d for d in m["doors"] if (d["x"], d["y"]) == (14, 6))
        self.assertEqual((k["closed"], m["changes"][k["c"]]), (True, [[8.0, True], [12.0, False], [21.0, True]]))
        self.assertTrue(m["seamless"])
        self.assertEqual({a["name"]: a["fov"] for a in m["actors"]}, {"patrol": 90, "desk": 110, "cook": 0, "player": 0})


class CacheDir(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.saved = {n: getattr(tf, n) for n in ("CACHE_DIR", "TIMEOUT")}
        tf.CACHE_DIR = Path(self.tmp.name)
        tf._errors.clear()

    def tearDown(self):
        for n, v in self.saved.items():
            setattr(tf, n, v)
        self.tmp.cleanup()


@NEEDS_APP
class SandboxPathTest(CacheDir):
    """How a blueprint reaches typst: through typst_figures' sandboxed compile, as data, never as source."""
    def test_the_author_text_reaches_typst_only_as_json(self):
        hostile = ROOM + 'title #read("/etc/passwd") ]) #panic("x")\nlabel 1,1 #import "@preview/evil:1.0.0": *\n'
        with mock.patch.object(tf, "compile_files", return_value="<svg/>") as compile_files:
            bp.render(hostile, "light")
        files = compile_files.call_args.args[0]
        self.assertEqual(sorted(files), ["blueprint.typ", "main.typ", "plan.json"])
        self.assertEqual(files["main.typ"], bp.MAIN)
        self.assertEqual(files["blueprint.typ"], bp.LIB)
        self.assertEqual(json.loads(files["plan.json"])["title"], '#read("/etc/passwd") ]) #panic("x")')

    def test_a_plan_that_does_not_parse_never_compiles(self):
        with mock.patch.object(tf, "_run") as run:
            with self.assertRaises(tf.FigureError) as ctx:
                bp.render("map\n#Q#\nend\n", "light")
        self.assertEqual(ctx.exception.status, 422)
        run.assert_not_called()

    def test_without_a_sandbox_it_is_a_503_and_never_runs(self):
        with mock.patch.object(tf, "available", lambda: "typst figures need bubblewrap (bwrap) on the server"), \
                mock.patch.object(tf, "_run") as run:
            with self.assertRaises(tf.FigureError) as ctx:
                bp.render(ROOM, "light")
        self.assertEqual(ctx.exception.status, 503)
        run.assert_not_called()

    def test_the_compile_goes_through_the_sandbox_command_line(self):
        with mock.patch.object(tf, "available", lambda: None), mock.patch.object(tf, "_system", lambda: "Linux"), \
                mock.patch.object(tf, "BWRAP", "/usr/bin/bwrap"), \
                mock.patch.object(tf, "_run", return_value=(0, b"<svg xmlns='http://www.w3.org/2000/svg'/>", b"")) as run:
            bp.render(ROOM, "light")
        argv = run.call_args.args[0]
        self.assertIn("/usr/bin/bwrap", argv)
        self.assertIn("--unshare-all", argv)
        self.assertEqual(run.call_args.args[1:], (tf.TIMEOUT, tf.MAX_SVG))

    def test_the_cache_key_follows_every_input(self):
        base = bp.cache_key("a", "light")
        self.assertTrue(base.startswith("bp-"))
        self.assertNotEqual(base, tf.cache_key("a", "light"), "never shared with a typst figure of the same text")
        self.assertNotEqual(base, bp.cache_key("b", "light"))
        self.assertNotEqual(base, bp.cache_key("a", "dark"))
        self.assertNotEqual(base, bp.cache_key("a", "light", lib="other"))
        self.assertNotEqual(base, bp.cache_key("a", "light", compiler="other"))
        with self.assertRaises(tf.FigureError) as ctx:
            bp.cache_key("a", "neon")
        self.assertEqual(ctx.exception.status, 400)


@NEEDS_APP
class DrawTest(CacheDir):
    def setUp(self):
        need_typst(self)
        super().setUp()

    def test_halcyon_draws_then_comes_from_the_cache_and_the_theme_changes_it(self):
        light, cached = bp.render(HALCYON, "light")
        again, cached_again = bp.render(HALCYON, "light")
        dark, cached_dark = bp.render(HALCYON, "dark")
        self.assertEqual((cached, cached_again, cached_dark), (False, True, False))
        self.assertEqual(light, again)
        self.assertNotEqual(light, dark)
        self.assertTrue(light.startswith("<svg "))
        self.assertIn("<pattern", light)                          # the hatching survived the cleaner
        self.assertNotIn("patternTransform", light)               # as self-relative tilings, which need no href

    def test_every_example_in_the_docs_draws_in_every_theme(self):
        examples = doc_examples()
        self.assertGreaterEqual(len(examples), 4)
        for source in examples:
            for theme in ("light", "dark", "mac"):
                svg, _ = bp.render(source, theme)
                self.assertTrue(svg.startswith("<svg "), source[:40])
                self.assertNotIn("<script", svg)

    def test_the_plan_sits_where_the_page_puts_the_moving_layer(self):
        d = bp.draw(bp.parse(HEIST))
        svg, _ = bp.render(HEIST, "light")
        width = float(re.match(r'<svg [^>]*viewBox="0 0 ([\d.]+) ', svg).group(1))
        self.assertAlmostEqual(width, (d["view"][2] - d["view"][0]) * d["unit"] + 2 * bp.SHEET_ORIGIN, places=1)

    def test_typst_in_a_label_is_only_text(self):
        svg, _ = bp.render(ROOM + 'title #panic("boom")\nlabel 1,1 #read("/etc/passwd")\n', "light")
        self.assertTrue(svg.startswith("<svg "))
        self.assertNotIn("root:", svg)

    def test_a_compile_past_its_time_is_stopped(self):
        tf.TIMEOUT = 0.001
        with self.assertRaises(tf.FigureError) as ctx:
            bp.render(HALCYON + "\n// a different key\n", "light")
        self.assertIn(ctx.exception.status, (503, 504))
        self.assertEqual(list(tf.CACHE_DIR.glob("*.svg")), [])

    def test_the_largest_map_draws_in_time(self):
        side = bp.MAX_SIDE
        rows = ["#" * side] + ["#" + "".join("#" if (x % 7 == 3 and y % 5) else "." for x in range(side - 2)) + "#" for y in range(side - 2)] + ["#" * side]
        source = "map\n" + "\n".join(rows) + "\nend\n" + "".join(f"sight {10 + i},{10 + i} {i * 22} 40 120\n" for i in range(16))
        started = time.monotonic()
        svg, _ = bp.render(source, "light")
        self.assertTrue(svg.startswith("<svg "))
        self.assertLess(time.monotonic() - started, tf.TIMEOUT + 3)


class EndpointTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.cache = tempfile.TemporaryDirectory()
        cls.server = Server(token=TOKEN, env_extra={"WRITER_TYPST_CACHE": cls.cache.name, "WRITER_BLUEPRINT_MAX_SOURCE": "4096"})
        cls.auth = {"Authorization": f"Bearer {TOKEN}"}

    @classmethod
    def tearDownClass(cls):
        cls.server.stop()
        cls.cache.cleanup()

    def post(self, path, body, headers=None):
        status, raw, hdrs = self.server.request("POST", path, body, headers or self.auth)
        return status, raw, hdrs

    def test_both_need_the_owners_token(self):
        for path in ("/api/blueprint/render", "/api/blueprint/export"):
            status, _, _ = self.server.request("POST", path, {"source": ROOM})
            self.assertEqual(status, 401, path)

    def test_bad_requests(self):
        self.assertEqual(self.post("/api/blueprint/render", {"theme": "light"})[0], 400)
        self.assertEqual(self.post("/api/blueprint/render", {"source": ROOM, "theme": "neon"})[0], 400)
        status, raw, _ = self.post("/api/blueprint/render", {"source": "x" * 4097})
        self.assertEqual(status, 413)
        status, raw, _ = self.post("/api/blueprint/render", {"source": ROOM + "door D\n"})
        self.assertEqual(status, 422)
        self.assertIn("line 7:", json.loads(raw)["detail"])
        self.assertEqual(self.post("/api/blueprint/export", {"source": ROOM, "format": "pdf"})[0], 400)

    def test_an_export_is_a_named_download(self):
        status, raw, hdrs = self.post("/api/blueprint/export", {"source": "title Test Yard\n" + ROOM, "format": "dxf"})
        self.assertEqual(status, 200)
        self.assertEqual(hdrs["Content-Disposition"], 'attachment; filename="test-yard.dxf"')
        self.assertTrue(raw.rstrip().endswith("EOF"))
        status, raw, hdrs = self.post("/api/blueprint/export", {"source": ROOM, "format": "map"})
        self.assertEqual(raw, "#####\n#...#\n#...#\n#####\n")

    def test_a_blueprint_is_drawn_then_served_from_the_cache(self):
        need_typst(self)
        status, raw, _ = self.post("/api/blueprint/render", {"source": ROOM, "theme": "sepia"})
        first = json.loads(raw)
        self.assertEqual(status, 200, first)
        self.assertTrue(first["svg"].startswith("<svg "))
        self.assertFalse(first["cached"])
        status, raw, _ = self.post("/api/blueprint/render", {"source": ROOM, "theme": "sepia"})
        self.assertEqual((status, json.loads(raw)["cached"]), (200, True))
        self.assertIsNone(json.loads(raw)["motion"])
        status, raw, _ = self.post("/api/blueprint/render", {"source": ROOM + "actor g route 1,1 3,1 loop\nactor player path 1,2 3,2\n"})
        motion = json.loads(raw)["motion"]
        self.assertEqual(status, 200)
        self.assertEqual([a["name"] for a in motion["actors"]], ["g", "player"])


if __name__ == "__main__":
    unittest.main()
