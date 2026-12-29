"""flow()'s areas (titled frames behind the boxes) and layers: where frames stand, what is refused, the automatic
layout, arrows that join an area, titles, what layers hide and in what order, the marks and the kit's area kinds.

    .venv/bin/python -m unittest tests.test_typst_areas

The compile tests need what test_typst_figures needs and skip without it.
"""
import random
import re
import sys
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO / "backend"))
sys.path.insert(0, str(REPO / "tests"))

from test_typst_figures import NEEDS_TYPST, CacheDir, along_path, drawing_height, drawing_width, path_corners, tf  # noqa: E402
from test_typst_kits import Documents, compiled_alone  # noqa: E402

if tf:
    from extensions import typst_kit_routes as routes
    from extensions import typst_kits as kits
    from extensions import typst_standalone

SIDES = ("right", "down", "left", "up")
SIDE, TOP = 14, 14      # between a frame and its members at the sides, and over the title's own height at the top


def walk(svg):
    """Every <path> with the matrix it is drawn through, in the order it is painted."""
    def times(m, n):
        return (m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
                m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5])

    def down(el, m):
        for name, args in re.findall(r"(\w+)\(([^)]*)\)", el.get("transform") or ""):
            a = [float(x) for x in args.replace(",", " ").split()]
            m = times(m, tuple(a) if name == "matrix" else (1, 0, 0, 1, a[0], a[1] if len(a) > 1 else 0))
        if el.tag.endswith("path"):
            yield el, m
        for child in el:
            if not child.tag.endswith("defs"):
                yield from down(child, m)

    yield from down(ET.fromstring(svg), (1, 0, 0, 1, 0, 0))


def marks(svg):
    """What a drawing with parts carries, as (left, right, top, bottom) from the origin, in the units of `at`:
    {"node": {i}, "area": {j}, "least": {j} of areas, "title": {j}, "points": {j} of areas}, and "arrows": {k: points along it}."""
    out = {"node": {}, "area": {}, "least": {}, "title": {}, "points": {}, "arrows": {}}
    rects = {1: "node", 8: "area", 9: "least", 10: "title"}
    origin, found = None, []
    for el, m in walk(svg):
        code = round(float(el.get("stroke-miterlimit") or 0))
        place = lambda p: (m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5])
        if code >= 100000:
            kind, i = divmod(code, 100000)
            if kind == 4:
                origin = place((0, 0))
            elif kind in rects or kind == 11:
                found.append((kind, i, [place(p) for p in path_corners(el.get("d"))]))
        extra = float(el.get("stroke-width") or 0) * 1e6 % 10000
        if round(extra) > 0 and abs(extra - round(extra)) < 0.001:
            out["arrows"].setdefault(round(extra) - 1, []).append([place(p) for p in along_path(el.get("d"))])
    ox, oy = origin
    for kind, i, points in found:
        points = [(x - ox, y - oy) for x, y in points]
        xs, ys = [p[0] for p in points], [p[1] for p in points]
        if kind == 11:
            out["points"][i] = points[:8]
        else:
            out[rects[kind]][i] = (min(xs), max(xs), min(ys), max(ys))
    out["arrows"] = {k: [(x - ox, y - oy) for stroke in strokes for x, y in stroke] for k, strokes in out["arrows"].items()}
    return out


def drawn(source, theme="light", parts=True):
    return marks(tf.compile_svg(source, theme, parts))


def union(rects):
    return (min(r[0] for r in rects), max(r[1] for r in rects), min(r[2] for r in rects), max(r[3] for r in rects))


def overlap(a, b, slack=0.01):
    return a[0] < b[1] - slack and a[1] > b[0] + slack and a[2] < b[3] - slack and a[3] > b[2] + slack


def inside(inner, outer, slack=0.01):
    return inner[0] >= outer[0] - slack and inner[1] <= outer[1] + slack and inner[2] >= outer[2] - slack and inner[3] <= outer[3] + slack


class Compiles(CacheDir):
    def setUp(self):
        super().setUp()
        tf.TIMEOUT = 30      # these are not tests of the time limit, and a busy machine is slow

    def near(self, got, want, tol=0.02, msg=None):
        self.assertEqual(len(got), len(want), msg)
        for g, w in zip(got, want):
            self.assertAlmostEqual(g, w, delta=tol, msg=f"{msg}: {got} != {want}")

    def refused(self, source):
        with self.assertRaises(tf.FigureError) as ctx:
            tf.render(source, "light")
        self.assertEqual(ctx.exception.status, 422, source)
        return ctx.exception.message

    def assertRound(self, found, j, members, areas=(), msg=None):
        """Area j's frame is round those nodes and areas with the margins and nothing more, but for the title's room."""
        held = union([found["node"][i] for i in members] + [found["area"][k] for k in areas])
        left, right, top, bottom = found["area"][j]
        title = found["title"][j]
        self.near((left, bottom), (held[0] - SIDE, held[3] + SIDE), msg=msg)
        self.near((top,), (held[2] - (title[3] - title[2]) - TOP,), msg=msg)
        self.near((right,), (max(held[1] + SIDE, left + title[1] - title[0] + 2 * SIDE),), msg=msg)


THREE = ('#flow(check: true, dir: "{dir}", (("u", "User"), ("web", "Web"), ("api", "API"), ("pay", "Pay"), ("key", "Keys", "db"), ("db", "Store", "db")), '
         'edges: (("u", "web"), ("web", "api"), ("api", "pay", "charge"), ("pay", "key"), ("api", "db")), '
         'areas: (("cloud", "In the cloud", ("web", "api", "db", "money")), ("money", "Payments", ("pay", "vault"), (colour: 2)), ("vault", "Vault", ("key",), (colour: 4))))')


@NEEDS_TYPST
class FrameTest(Compiles):
    def test_a_frame_is_round_what_it_holds_in_every_direction(self):
        for d in SIDES:
            found = drawn(f'#flow(check: true, dir: "{d}", (("a", "A"), ("b", "Bee bee"), ("c", "C", "db")), areas: (("m", "Machine", ("b", "c")),))')
            self.assertRound(found, 0, (1, 2), msg=d)
            self.assertEqual(found["least"][0], found["area"][0], d)
            self.assertFalse(overlap(found["area"][0], found["node"][0]), d)

    def test_it_grows_with_what_it_holds(self):
        chart = '#flow((("a", "{}"), ("b", "B")), areas: (("m", "M", ("a", "b")),))'
        short, long = (drawn(chart.format(label))["area"][0] for label in ("A", "A much longer label than that"))
        self.assertGreater(long[1] - long[0], short[1] - short[0] + 100)

    def test_three_deep_each_is_round_the_next_in_every_direction(self):
        for d in SIDES:
            found = drawn(THREE.format(dir=d))
            self.assertRound(found, 2, (4,), msg=d)
            self.assertRound(found, 1, (3,), (2,), msg=d)
            self.assertRound(found, 0, (1, 2, 5), (1,), msg=d)
            self.assertFalse(overlap(found["area"][0], found["node"][0]), d)
            self.assertFalse(overlap(found["area"][1], found["node"][5]), d)

    def test_a_frame_of_its_own_and_never_smaller_than_needed(self):
        chart = '#flow((("a", "A"), ("b", "B")), areas: (("m", "M", ("a", "b"){}),))'
        need = drawn(chart.format(""))["area"][0]
        width, height = need[1] - need[0], need[3] - need[2]
        found = drawn(chart.format(", (at: (60pt, 20pt), size: (400pt, 300pt))"))
        self.near(found["area"][0], (-140, 260, -130, 170))
        self.near(found["least"][0], need)
        # too small a size is not taken, and a frame put elsewhere still reaches what it holds
        self.near(drawn(chart.format(", (size: (10pt, 10pt))"))["area"][0], need)
        moved = drawn(chart.format(", (at: (300pt, 200pt), size: (20pt, 20pt))"))
        self.near(moved["area"][0], union([need, (290, 310, 190, 210)]))
        # a size alone is about the middle of what it holds, a place alone is for a frame as large as needed
        x, y = (need[0] + need[1]) / 2, (need[2] + need[3]) / 2
        self.near(drawn(chart.format(f", (size: (300pt, {height + 40}pt))"))["area"][0], (x - 150, x + 150, y - height / 2 - 20, y + height / 2 + 20))
        self.near(drawn(chart.format(", (at: (500pt, 0pt))"))["area"][0], union([need, (500 - width / 2, 500 + width / 2, -height / 2, height / 2)]))

    def test_an_empty_area_has_a_size_of_its_own_and_a_place(self):
        found = drawn('#flow((("a", "A"),), areas: (("e", "Nothing yet", ()),))')
        left, right, top, bottom = found["area"][0]
        self.assertGreaterEqual(right - left, 96)
        self.assertGreaterEqual(bottom - top, 56)
        self.assertFalse(overlap(found["area"][0], found["node"][0]))
        self.near(drawn('#flow((("a", "A"),), areas: (("e", "E", (), (at: (200pt, 100pt), size: (120pt, 80pt))),))')["area"][0], (140, 260, 60, 140))
        # placed with no arrow to it, it is no part of the layout
        alone, beside = (drawn(f'#flow((("a", "A"), ("b", "B")){more})')["node"] for more in ("", ', areas: (("e", "E", (), (at: (0pt, 0pt))),)'))
        for i in (0, 1):
            self.near(alone[i], beside[i])
        only = drawn('#flow((), areas: (("e", "Only this", ()),))')
        self.assertEqual((list(only["area"]), only["node"]), ([0], {}))

    def test_nothing_is_in_an_area_but_what_it_names(self):
        found = drawn('#flow((("a", "A", (at: (0pt, 0pt))), ("b", "B", (at: (0pt, 60pt)))), edges: none, areas: (("m", "M", ("a",), (at: (0pt, 0pt), size: (200pt, 200pt))),))')
        self.near(found["area"][0], (-100, 100, -100, 100))
        self.assertIn('"b" lies in the area "m", which does not hold it',
                      self.refused('#flow(check: true, (("a", "A", (at: (0pt, 0pt))), ("b", "B", (at: (0pt, 60pt)))), edges: none, areas: (("m", "M", ("a",), (at: (0pt, 0pt), size: (200pt, 200pt))),))'))


@NEEDS_TYPST
class HandPlacedTest(Compiles):
    """A frame made by hand: an area round boxes that all have places of their own."""
    PLACES = ((0, 0), (130, -40), (130, 60), (10, 75), (-90, -120))

    def chart(self, places, dir="right", more="", check="true", sizes=()):
        shapes = ('"rect"', '"pill"', '"db"', '"text"', '"diamond"')
        nodes = ", ".join(f'("n{i}", "Box {i}", {shapes[i % 5]}, (at: ({x}pt, {y}pt){", size: (90pt, 40pt)" if i in sizes else ""}))'
                          for i, (x, y) in enumerate(places))
        held = "".join(f'"n{i}", ' for i in range(len(places)))
        return f'#flow(check: {check}, dir: "{dir}", ({nodes},), edges: (("n0", "n1"), ("n1", "n2")), areas: (("m", "By hand", ({held}){more}),))'

    def test_the_frame_is_round_the_places_in_every_direction(self):
        for d in SIDES:
            found = drawn(self.chart(self.PLACES, d, sizes=(1,)))
            for i, (x, y) in enumerate(self.PLACES):
                left, right, top, bottom = found["node"][i]
                self.near(((left + right) / 2, (top + bottom) / 2), (x, y), msg=d)
            self.assertRound(found, 0, range(5), msg=d)

    def test_it_is_the_same_in_every_direction_and_with_no_arrows(self):
        frames = [drawn(self.chart(self.PLACES, d))["area"][0] for d in SIDES]
        frames.append(drawn(self.chart(self.PLACES).replace('edges: (("n0", "n1"), ("n1", "n2"))', "edges: none"))["area"][0])
        for frame in frames[1:]:
            self.near(frame, frames[0])

    def test_boxes_far_apart_on_top_of_each_other_or_alone(self):
        for places in ([(-900, -700), (1200, 800)], [(0, 0), (0, 0), (5, 3)], [(40, 40)], [(x * 30, -x * 30) for x in range(8)]):
            if len(places) < 3:
                chart = self.chart(places + [(places[-1][0] + 200, places[-1][1])] * (3 - len(places)), check="false")
            else:
                chart = self.chart(places, check="false")
            found = drawn(chart)
            self.assertRound(found, 0, found["node"], msg=str(places))

    def test_random_places(self):
        for seed in range(6):
            r = random.Random(seed)
            places = [(r.randrange(-300, 300), r.randrange(-300, 300)) for _ in range(r.randint(3, 7))]
            found = drawn(self.chart(places, SIDES[seed % 4], check="false"))
            self.assertRound(found, 0, range(len(places)), msg=f"seed {seed}")

    def test_a_big_frame_behind_them_by_hand(self):
        found = drawn(self.chart(self.PLACES, more=", (at: (20pt, -20pt), size: (500pt, 360pt))"))
        self.near(found["area"][0], (-230, 270, -200, 160))
        for box in found["node"].values():
            self.assertTrue(inside(box, found["area"][0]))

    def test_it_is_painted_behind_all_of_them(self):
        order = [el.get("stroke") or el.get("fill") for el, _ in walk(tf.compile_svg(self.chart(self.PLACES), "light"))]
        frame = next(i for i, colour in enumerate(order) if colour and colour.startswith("#6b6456") and len(colour) == 9)
        boxes = [i for i, colour in enumerate(order) if colour in (tf.themes()["light"][f"dia-{n}"] for n in (1, 2, 3, 5))]
        arrows = [i for i, colour in enumerate(order) if colour == tf.themes()["light"]["ink-soft"]]
        self.assertLess(frame, min(boxes + arrows))

    def test_a_box_of_another_that_is_placed_outside_changes_nothing(self):
        chart = self.chart(self.PLACES)
        more = chart.replace(",), edges:", ', ("z", "Other", (at: (600pt, 0pt))),), edges:')
        self.near(drawn(more)["area"][0], drawn(chart)["area"][0])


@NEEDS_TYPST
class RefusedTest(Compiles):
    def test_areas_that_make_no_sense_say_which(self):
        nodes = '(("a", "A"), ("b", "B"))'
        for areas, words in (
            ('(("m", "M", ("a", "zz")),)', ['"m" holds "zz"', "neither a node nor an area"]),
            ('(("m", "M", ("m",)),)', ["circle", '"m" is in "m"']),
            ('(("m", "M", ("n",)), ("n", "N", ("o",)), ("o", "O", ("m",)))', ["circle", '"n"', '"o"']),
            ('(("m", "M", ("a",)), ("n", "N", ("a",)))', ['"a" is in two areas, "m" and "n"']),
            ('(("m", "M", ("a", "a")),)', ['names "a" twice']),
            ('(("o", "O", ()), ("m", "M", ("o",)), ("n", "N", ("o",)))', ['"o" is in two areas']),
            ('(("a", "M", ("b",)),)', ['"a" is both a node and an area']),
            ('(("m", "M", ()), ("m", "N", ()))', ['two areas are called "m"']),
            ('(("m", "M", ("a")),)', ['area "m"', "needs a comma"]),
            ('(("m", "M", ("a",)))', ["one area needs a comma"]),
            ('(("m", "M"),)', ["an area is"]),
            ('(("m", "M", (), "dashed"),)', ["options are a dictionary"]),
            ('(("m", "M", (), (colour: "red")),)', ['area "m"', "colour is a number"]),
            ('(("m", "M", (), (at: (1, 2))),)', ['area "m"', "at is two lengths"]),
            ('(("m", "M", (), (size: (9000pt, 1pt))),)', ['area "m"', "between"]),
        ):
            message = self.refused(f"#flow({nodes}, areas: {areas})")
            for word in words:
                self.assertIn(word, message, areas)
        self.assertIn('Areas: m', self.refused(f'#flow({nodes}, edges: (("a", "q"),), areas: (("m", "M", ()),))'))

    def test_layers_that_make_no_sense_say_which(self):
        for source, words in (
            ('layers: ("A")', ["needs a comma"]),
            ('layers: ("A", "A")', ['two layers are called "A"']),
            ('layers: ("A", (hidden: true))', ["a layer is"]),
            ('layers: (("A", (hidden: 1)),)', ['layer "A"', "hidden is true or false"]),
        ):
            message = self.refused(f'#flow((("a", "A"),), {source})')
            for word in words:
                self.assertIn(word, message, source)
        for chart, whose in (
            ('#flow((("a", "A", (layer: "Z")),), layers: ("B",))', 'node "a"'),
            ('#flow((("a", "A"), ("b", "B")), edges: (("a", "b", (layer: "Z")),), layers: ("B",))', 'the arrow from "a" to "b"'),
            ('#flow((("a", "A"),), areas: (("m", "M", (), (layer: "Z")),), layers: ("B",))', 'area "m"'),
        ):
            message = self.refused(chart)
            for word in (whose, 'no layer "Z"', "Layers: B"):
                self.assertIn(word, message)

    def test_without_layers_a_layer_means_nothing(self):
        plain = tf.compile_svg('#flow((("a", "A"),))', "light")
        self.assertEqual(tf.compile_svg('#flow((("a", "A", (layer: "Z")),))', "light"), plain)


def random_chart(seed):
    r = random.Random(seed)
    n = r.randint(4, 9)
    texts = ("Short", "A much longer node label here", "x", "Two\\nlines", "Signed in?")
    shapes = ("rect", "pill", "diamond", "db", "hex", "circle")
    nodes = ",".join(f'("n{i}", "{r.choice(texts)}", "{r.choice(shapes)}")' for i in range(n))
    pairs = [(r.randrange(j), j) for j in range(1, n)] + [(r.randrange(n), r.randrange(n)) for _ in range(r.randint(0, 2))]
    notes = ("yes", "no", "a fairly long edge label")
    edges = [f'("n{a}", "n{b}"' + (f', "{r.choice(notes)}"' if r.random() < 0.4 else "") + ")" for a, b in pairs if a != b]
    free = [f"n{i}" for i in range(n)]
    r.shuffle(free)
    areas = []      # (id, what it holds, whether it is in another)
    for k in range(r.randint(1, 4)):
        take = r.randint(0, 3)
        holds, free = free[:take], free[take:]
        loose = [a for a in areas if not a[2]]
        if loose and r.random() < 0.5:
            inner = r.choice(loose)
            holds.append(inner[0])
            inner[2] = True
        areas.append([f"a{k}", holds, False])
    titles = ("Host", "A rather long title for a small area", "N")
    text = ",".join(f'("{a}", "{r.choice(titles)}", (' + "".join(f'"{h}",' for h in holds) + "))" for a, holds, _ in areas)
    source = f'#flow(check: true, dir: "{SIDES[seed % 4]}", ({nodes},), edges: ({",".join(edges)},), areas: ({text},))'
    return source, n, areas


@NEEDS_TYPST
class LayoutTest(Compiles):
    def test_a_random_batch_keeps_every_frame_to_its_own(self):
        for seed in range(24):
            source, n, areas = random_chart(seed)
            found = drawn(source)      # check: true refuses a box on a box, a label on a box and a box in a foreign frame
            ids = [a for a, _, _ in areas]
            held = {a: set(holds) for a, holds, _ in areas}
            def every(a):
                return set().union(*({one} | (every(one) if one in held else set()) for one in held[a])) if held[a] else set()
            for j, a in enumerate(ids):
                for i in range(n):
                    self.assertEqual(inside(found["node"][i], found["area"][j]), f"n{i}" in every(a), f"seed {seed}: n{i} and {a}")
                    if f"n{i}" not in every(a):
                        self.assertFalse(overlap(found["node"][i], found["area"][j]), f"seed {seed}: n{i} on {a}")
                for k, b in enumerate(ids[:j]):
                    if a not in every(b) and b not in every(a):
                        self.assertFalse(overlap(found["area"][j], found["area"][k]), f"seed {seed}: {a} on {b}")

    def test_members_come_out_together_though_listed_apart(self):
        for d in SIDES:
            found = drawn(f'#flow(check: true, dir: "{d}", (("s", "S"), ("a", "A"), ("x", "Stranger"), ("b", "B")), '
                          'edges: (("s", "a"), ("s", "x"), ("s", "b")), areas: (("m", "M", ("a", "b")),))')
            self.assertFalse(overlap(found["area"][0], found["node"][2]), d)
            across = 2 if d in ("right", "left") else 0
            a, b = sorted((found["node"][1], found["node"][3]), key=lambda box: box[across])
            self.assertLess(b[across] - a[across + 1], 30, d)

    def test_a_frame_leaves_room_for_the_arrows_labels(self):
        for d in SIDES:
            tf.compile_svg(f'#flow(check: true, dir: "{d}", (("a", "A"), ("b", "B"), ("c", "C")), edges: (("a", "b", "a long label indeed"), ("b", "c", "and another")), '
                           'areas: (("m", "M", ("a",)), ("n", "N", ("b",)), ("o", "O", ("c",))))', "light")


@NEEDS_TYPST
class ArrowTest(Compiles):
    NODES = '(("a", "A"), ("b", "B"), ("c", "C"))'
    AREA = 'areas: (("m", "M", ("b", "c")),)'

    def test_an_arrow_takes_hold_of_the_frame(self):
        for d in SIDES:
            for edge in ('("a", "m")', '("m", "a")'):
                found = drawn(f'#flow(dir: "{d}", {self.NODES}, edges: ({edge},), {self.AREA})')
                left, right, top, bottom = found["area"][0]
                points = found["arrows"][0]
                gap = min(min(abs(x - left), abs(x - right)) if top - 1 <= y <= bottom + 1 else 99 for x, y in points)
                gap = min(gap, min(min(abs(y - top), abs(y - bottom)) if left - 1 <= x <= right + 1 else 99 for x, y in points))
                self.assertLess(gap, 1.5, f"{d} {edge}")
                self.assertFalse(any(left + 6 < x < right - 6 and top + 6 < y < bottom - 6 for x, y in points), f"{d} {edge} goes in")

    def test_it_has_the_named_points(self):
        found = drawn(f'#flow({self.NODES}, edges: (("a", "m", (to: "top")),), {self.AREA})')
        left, right, top, bottom = found["area"][0]
        self.near(found["points"][0][0], ((left + right) / 2, top))
        self.near(found["points"][0][2], (right, (top + bottom) / 2))
        self.assertLess(min(abs(x - (left + right) / 2) + abs(y - top) for x, y in found["arrows"][0]), 1.5)

    def test_there_is_no_arrow_between_an_area_and_what_it_holds(self):
        found = drawn(f'#flow({self.NODES}, edges: (("m", "b"), ("m", "m"), ("c", "m"), ("a", "m")), {self.AREA})')
        self.assertEqual(sorted(found["arrows"]), [3])

    def test_areas_join_areas_and_labels_fit(self):
        for d in SIDES:
            found = drawn(f'#flow(check: true, dir: "{d}", (("a", "A"), ("b", "B")), edges: (("m", "n", "a label between two"), ("n", "e"),), '
                          'areas: (("m", "M", ("a",)), ("n", "N", ("b",)), ("e", "Empty", ())))')
            self.assertEqual(sorted(found["arrows"]), [0, 1], d)

    def test_a_point_named_on_a_box_still_works_beside_areas(self):
        tf.compile_svg(f'#flow(check: true, {self.NODES}, edges: (("a", "m", "", (from: "top", to: "top")),), {self.AREA})', "light")


def crossed(found, j):
    left, right, top, bottom = found["title"][j]
    return any(left < x < right and top < y < bottom for points in found["arrows"].values() for x, y in points)


def corner(found, j):
    (left, right, top, bottom), (x0, x1, y0, y1) = found["area"][j], found["title"][j]
    return ("top" if y0 - top < bottom - y1 else "bottom") + "-" + ("left" if x0 - left < right - x1 else "right")


BANK = ('#flow(kit: "Architecture", key: true, check: true, (("me", "Customer", (kind: "person")), ("app", "Shop", (kind: "app")), '
        '("api", "Orders", (kind: "service")), ("db", "Store", (kind: "db")), ("q", "Jobs", (kind: "queue")), ("bank", "Card payments", (kind: "outside"))), '
        'edges: (("me", "app", (kind: "request")), ("app", "api", (kind: "request")), ("api", "db", (kind: "request")), ("api", "q", (kind: "message")), ("api", "bank", "charge", (kind: "request"))), '
        'areas: (("net", "Private network", ("box",), (kind: "network")), ("box", "Server one", ("api", "db", "q"), (kind: "host")), ("them", "The bank", ("bank",), (kind: "external"))))')


@NEEDS_TYPST
class TitleTest(Compiles):
    def test_a_title_gets_out_of_an_arrows_way(self):
        found = drawn(BANK)
        self.assertEqual([corner(found, j) for j in range(3)], ["top-left", "top-left", "top-right"])
        self.assertFalse(any(crossed(found, j) for j in range(3)))
        for d in SIDES:
            found = drawn(BANK.replace("#flow(", f'#flow(dir: "{d}", '))
            self.assertFalse(any(crossed(found, j) for j in range(3)), d)

    # a box that is placed, and two arrows of others run through its frame: along the top row of it, along the bottom one
    def rows(self, *rows):
        nodes = "".join(f', ("l{k}", "L", (at: (-160pt, {y}pt))), ("r{k}", "R", (at: (160pt, {y}pt)))' for k, y in enumerate(rows))
        edges = "".join(f'("l{k}", "r{k}"), ' for k in range(len(rows)))
        return f'#flow((("a", "A wide enough box", (at: (0pt, 0pt))){nodes},), edges: ({edges}), areas: (("m", "Title", ("a",)),))'

    def test_the_corners_are_tried_in_turn(self):
        self.assertEqual(corner(drawn(self.rows()), 0), "top-left")
        found = drawn(self.rows(-21))
        self.assertEqual((corner(found, 0), crossed(found, 0)), ("bottom-left", False))

    def test_a_title_crossed_in_every_corner_has_a_patch_of_the_areas_tint(self):
        source = self.rows(-21, 15)
        found = drawn(source)
        self.assertEqual((corner(found, 0), crossed(found, 0)), ("top-left", True))
        order = list(walk(tf.compile_svg(source, "light")))
        solid = lambda el: el.get("fill", "").startswith("#") and len(el.get("fill")) == 7 and el.get("stroke") is None
        patch = [i for i, (el, _) in enumerate(order) if solid(el)]
        lines = [i for i, (el, _) in enumerate(order) if el.get("stroke") == tf.themes()["light"]["ink-soft"]]
        self.assertEqual(len(patch), 1)
        self.assertGreater(patch[0], max(lines), "over the arrows")
        self.assertEqual([el for el, _ in walk(tf.compile_svg(self.rows(-21), "light")) if solid(el)], [])


@NEEDS_TYPST
class LayerTest(Compiles):
    LAYERS = 'layers: ("Today", ("Planned", (hidden: {})))'
    AUTO = ('#flow(check: true, (("web", "Web"), ("new", "A new cache", (layer: "Planned")), ("api", "API"), ("db", "Store", "db")), '
            'edges: (("web", "api"), ("api", "new", "warm", (layer: "Planned")), ("api", "db"), ("web", "new")), '
            'areas: (("m", "Machine", ("web", "api")), ("n", "Later", ("new",), (layer: "Planned"))), {})')

    def test_hidden_things_are_not_drawn_and_move_nothing(self):
        shown, hidden = (drawn(self.AUTO.format(self.LAYERS.format(on))) for on in ("false", "true"))
        self.assertEqual((sorted(shown["node"]), sorted(hidden["node"])), ([0, 1, 2, 3], [0, 2, 3]))
        self.assertEqual((sorted(shown["area"]), sorted(hidden["area"])), ([0, 1], [0]))
        # its arrow, and the arrow of the first layer that ends on a hidden box
        self.assertEqual((sorted(shown["arrows"]), sorted(hidden["arrows"])), ([0, 1, 2, 3], [0, 2]))
        for i in (0, 2, 3):
            self.near(hidden["node"][i], shown["node"][i])
        self.near(hidden["area"][0], shown["area"][0])

    def test_an_area_keeps_its_frame_though_what_it_holds_is_hidden(self):
        chart = '#flow((("a", "A"), ("b", "B", (layer: "Planned"))), areas: (("m", "M", ("a", "b")),), {})'
        shown, hidden = (drawn(chart.format(self.LAYERS.format(on))) for on in ("false", "true"))
        self.near(hidden["area"][0], shown["area"][0])

    def test_placed_ones_stand_where_they_did_and_go_round_nothing_unseen(self):
        chart = ('#flow(check: true, (("a", "A", (at: (0pt, 0pt))), ("wall", "Wall", (at: (100pt, 0pt), layer: "Planned")), ("b", "B", (at: (200pt, 0pt)))), '
                 'edges: (("a", "b"),), {})')
        shown, hidden = (drawn(chart.format(self.LAYERS.format(on))) for on in ("false", "true"))
        for i in (0, 2):
            self.near(hidden["node"][i], shown["node"][i])
        self.assertGreater(max(abs(y) for _, y in shown["arrows"][0]), 10, "round it")
        self.assertLess(max(abs(y) for _, y in hidden["arrows"][0]), 6, "straight, but for its head")

    def test_an_arrow_to_a_hidden_area_is_not_drawn(self):
        found = drawn(f'#flow((("a", "A"),), edges: (("a", "m"),), areas: (("m", "M", (), (layer: "Planned")),), {self.LAYERS.format("true")})')
        self.assertEqual((found["arrows"], found["area"]), ({}, {}))

    def test_everything_hidden_says_so(self):
        source = '#flow((("a", "A"),), layers: (("L", (hidden: true)),))'
        svg = tf.compile_svg(source, "light", True)
        self.assertEqual(drawn(source)["node"], {})
        self.assertGreater(drawing_width(svg), 100)

    def test_locked_draws_the_same(self):
        chart = '#flow((("a", "A"), ("b", "B")), layers: ({},))'
        self.assertEqual(tf.compile_svg(chart.format('"L"'), "light"), tf.compile_svg(chart.format('("L", (locked: true))'), "light"))

    def painted(self, source):
        """The palette numbers of the box outlines and area frames, in the order they are painted."""
        palette = tf.themes()["light"]
        of = {palette[f"dia-{n}"]: n for n in range(1, 7)}
        out = []
        for el, _ in walk(tf.compile_svg(source, "light")):
            stroke = el.get("stroke") or ""
            if stroke in of:
                out.append(f"box{of[stroke]}")
            elif len(stroke) == 9 and stroke[:7] in of:
                out.append(f"area{of[stroke[:7]]}")
        return out

    def test_a_later_layer_is_in_front_of_all_of_an_earlier_one(self):
        chart = ('#flow((("a", "A", 1, (layer: "{a}")), ("b", "B", 2, (at: (10pt, 4pt), layer: "{b}"))), edges: none, '
                 'areas: (("m", "M", ("a",), (colour: 3, layer: "{a}")), ("n", "N", ("b",), (colour: 4, layer: "{b}"))), layers: ("low", "high"))')
        self.assertEqual(self.painted(chart.format(a="low", b="high")), ["area3", "box1", "area4", "box2"])
        self.assertEqual(self.painted(chart.format(a="high", b="low")), ["area4", "box2", "area3", "box1"])

    def test_within_a_layer_the_list_is_the_order_and_the_outer_area_is_behind(self):
        areas = ('("in", "In", ("a",), (colour: 2))', '("out", "Out", ("in",), (colour: 3))', '("x", "X", ("b",), (colour: 4))')
        chart = '#flow((("a", "A", 1), ("b", "B", 5, (at: (0pt, 0pt)))), edges: none, areas: ({},))'
        self.assertEqual(self.painted(chart.format(", ".join(areas))), ["area3", "area2", "area4", "box1", "box5"])
        self.assertEqual(self.painted(chart.format(", ".join(reversed(areas)))), ["area4", "area3", "area2", "box1", "box5"])


@NEEDS_TYPST
class AreaMarksTest(Compiles):
    CHART = THREE.format(dir="right")

    def test_the_drawing_is_the_same_but_for_the_marks(self):
        for d in SIDES:
            plain, marked = (tf.compile_svg(THREE.format(dir=d), "light", parts) for parts in (False, True))
            self.assertEqual((drawing_width(plain), drawing_height(plain)), (drawing_width(marked), drawing_height(marked)), d)
            seen = lambda svg: sorted((el.get("d"), el.get("stroke", "")[:7], tuple(round(v, 3) for v in m))
                                      for el, m in walk(svg) if el.get("stroke") != "#00000000" and not el.get("stroke-width", "").startswith("0.9"))
            self.assertEqual(seen(plain), seen(marked), d)

    def test_each_area_that_is_seen_is_marked_once(self):
        found = drawn(self.CHART)
        for key in ("area", "least", "title", "points"):
            self.assertEqual(sorted(found[key]), [0, 1, 2], key)
        self.assertEqual({len(p) for p in found["points"].values()}, {8})

    def test_the_cleaner_has_nothing_new_to_let_through(self):
        marked = tf.compile_svg(BANK, "light", True, tf.kit_files(BANK))
        self.assertEqual(tf.sanitize_svg(marked), marked)
        self.assertEqual(tf.SANITIZER, "1")

    def test_a_background_is_its_colour_or_none(self):
        def frame(options):
            svg = tf.render(f'#flow((("a", "A"),), areas: (("m", "", ("a",){options}),))', "light")[0]
            return [[colour for colour in re.findall(what + r'="(#[0-9a-f]{8})"', svg) if not colour.endswith("00")] for what in ("fill", "stroke")]
        light = tf.themes()["light"]
        (fill,), (stroke,) = frame(", (colour: 2)")
        self.assertEqual((fill[:7], stroke[:7]), (light["dia-2"], light["dia-2"]))
        self.assertGreater(int(fill[7:], 16), 0x20, "strong enough to see")
        (grey,), _ = frame("")
        self.assertNotEqual(grey[7:], fill[7:])
        self.assertEqual(frame(", (colour: 2, fill: none)"), [[], [stroke]])
        with self.assertRaises(tf.FigureError) as refused:
            tf.render('#flow((("a", "A"),), areas: (("m", "", ("a",), (fill: red)),))', "light")
        self.assertIn('area "m": fill is none', str(refused.exception.detail if hasattr(refused.exception, "detail") else refused.exception))

    def test_every_theme_draws_them(self):
        for theme in tf.themes():
            tf.render(self.CHART, theme)


AREAS = """#kit(name: "Mine", pieces: ((id: "box", colour: 1),), areas: (
  (id: "soft", line: "dashed", colour: 6, meaning: "A soft one"),
  (id: "bare", name: "Bare"),
))
"""


@NEEDS_TYPST
class AreaKindTest(Documents):
    def chart(self, options, key=""):
        return f'#flow(kit: "Mine", (("a", "A"), ("b", "B")), areas: (("m", "M", ("a",){options}),){key})'

    def draw(self, options, key=""):
        self.docs["kits/Mine.typ"] = AREAS
        return tf.render(self.chart(options, key), "light")[0]

    def test_a_kind_gives_the_look_and_what_the_area_says_wins(self):
        self.assertEqual(self.draw(", (kind: \"bare\")"), self.draw(""))
        self.assertEqual(self.draw(", (kind: \"soft\", colour: 2)"), self.draw(", (colour: 2, kind: \"soft\")"))
        self.assertNotEqual(self.draw(", (kind: \"soft\")"), self.draw(", (colour: 6)"), "the line is dashed")
        self.assertNotEqual(self.draw(", (kind: \"soft\", colour: 2)"), self.draw(", (kind: \"soft\")"))

    def test_an_unknown_kind_is_named_with_what_there_is(self):
        self.docs["kits/Mine.typ"] = AREAS
        status, message = self.refused(self.chart(', (kind: "zz")'))
        self.assertEqual(status, 422)
        for word in ('area "m"', 'no area "zz"', "soft, bare"):
            self.assertIn(word, message)

    def test_the_key_says_what_areas_are_seen(self):
        plain, keyed = self.draw(""), self.draw("", ", key: true")
        self.assertEqual(plain, keyed, "nothing of a kind to say")
        self.assertGreater(drawing_height(self.draw(', (kind: "soft")', ", key: true")), drawing_height(plain) + 20)
        hidden = self.draw(', (kind: "soft", layer: "L")', ', key: true, layers: ("B", ("L", (hidden: true)))')
        self.assertEqual(drawing_height(hidden), drawing_height(self.draw(', (layer: "L")', ', layers: ("B", ("L", (hidden: true)))')))

    def test_a_key_lists_only_the_pieces_that_are_seen(self):
        self.docs["kits/Mine.typ"] = AREAS
        chart = '#flow(kit: "Mine", key: true, (("a", "A", (kind: "box", layer: "L")), ("b", "B")), layers: ("B", ("L", (hidden: {}))))'
        shown, hidden = (drawing_height(tf.render(chart.format(on), "light")[0]) for on in ("false", "true"))
        self.assertGreater(shown, hidden + 20)

    def test_the_architecture_kit_has_its_areas_and_means_them(self):
        found = routes._described("Architecture", kits.text("Architecture"))
        self.assertEqual([(a["id"], a["meaning"]) for a in found["areas"]],
                         [("host", "A machine or host"), ("network", "A network"), ("external", "Outside our control")])
        self.assertEqual(routes._described("x", '#kit(name: "x")')["areas"], [])

    def test_a_broken_area_kind_says_which(self):
        for text, words in (
            ('#kit(name: "Mine", areas: ((id: "a", line: "wavy"),))', ['area "a"', "line is one of"]),
            ('#kit(name: "Mine", areas: ((id: "a"), (id: "a")))', ["two areas"]),
            ('#kit(name: "Mine", areas: (id: "a"))', ["one area needs a comma"]),
        ):
            self.docs["kits/Mine.typ"] = text
            status, message = self.refused(self.chart(""))
            self.assertEqual(status, 422, text)
            for word in words:
                self.assertIn(word, message)

    def test_the_sheet_and_the_file_on_its_own(self):
        self.docs["kits/Mine.typ"] = AREAS
        self.assertGreater(drawing_height(tf.render(AREAS, "light")[0]), 40)
        for source in (self.chart(', (kind: "soft")', ', key: true, edges: (("b", "m"),), layers: ("L",)'), BANK, THREE.format(dir="down")):
            self.assertEqual(compiled_alone(typst_standalone.standalone(source)), tf.render(source, "light")[0], source)


if __name__ == "__main__":
    unittest.main()
