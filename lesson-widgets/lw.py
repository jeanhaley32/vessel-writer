#!/usr/bin/env python3
"""lw: put a toolkit widget into the running lesson, reset it, or take it out.

  lw.py list
  lw.py example sorter                      print the widget's example data
  lw.py put sorter --panel wall --tab Wall --title "The Alert Wall" --data cards.json
  lw.py reset --panel wall                  clear what the player has entered so far
  lw.py remove --panel wall

The page takes the widget as an html panel. Each widget is the shared base plus its
own file, joined here, so a fix to widgets/_base.html reaches every widget on its next put.
"""
import re
import argparse
import json
import os
import pathlib
import sys
import time
import urllib.error
import urllib.request

HERE = pathlib.Path(__file__).resolve().parent
DEFAULT_URL = os.environ.get("LESSON_URL", "http://127.0.0.1:8791")
HTML_CAP = 384 * 1024


def names() -> list[str]:
    return sorted(p.stem for p in (HERE / "widgets").glob("*.html") if not p.stem.startswith("_"))


def _tidy(src: str) -> str:
    """The stamp drawings without their indentation and comments, so the page stays under its size limit."""
    src = re.sub(r"^[ \t]+", "", src, flags=re.M)
    src = re.sub(r"^//.*\n", "", src, flags=re.M)
    src = re.sub(r"[ \t]*//[^\"'\n]*$", "", src, flags=re.M)
    src = re.sub(r"/\*.*?\*/", "", src, flags=re.S)                  # block comments
    src = re.sub(r"\n\s*\n+", "\n", src)                               # blank lines
    return re.sub(r"(?<=[\d)]), (?=[-\d\"(])", ",", src)            # the space after a comma between numbers and colour names


def _unindent(src: str) -> str:
    """The widget without its leading indentation, which the page never needs. Lines inside a multi-line
    template string keep theirs, since there the spaces are part of the text."""
    out, in_template = [], False
    for line in src.split("\n"):
        out.append(line if in_template else line.lstrip(" "))
        if line.count("`") % 2:
            in_template = not in_template
    return "\n".join(out)


def build(name: str) -> str:
    if name not in names():
        sys.exit(f"no widget {name!r}; have: {', '.join(names())}")
    html = (HERE / "widgets" / "_base.html").read_text() + _unindent((HERE / "widgets" / f"{name}.html").read_text())
    for marker, kit in (("/*STYLE_PIXEL16*/", "pixel16.js"), ("/*STYLE_VGA*/", "vga.js")):      # the explorer's art styles, kept as files of their own
        if marker in html:
            kit_src = (HERE / "styles" / kit).read_text()
            art = HERE / "styles" / "stamps" / kit[:-3]                         # the stamp drawings of this style, one file per group
            kit_src = kit_src.replace("/*STAMP_ART_%s*/" % kit[:-3].upper(), "\n".join(_tidy(f.read_text()) for f in sorted(art.glob("*.js"))))
            html = html.replace(marker, kit_src)
    if "__STAMPS__" in html:          # the explorer's table of stamp sizes: id -> [width, height, solid]
        html = html.replace('"__STAMPS__"', json.dumps(json.loads((HERE / "stamps.json").read_text()), separators=(",", ":")))
    if len(html.encode()) > HTML_CAP:
        sys.exit(f"{name} is {len(html.encode())} bytes, over the page's {HTML_CAP} limit")
    return html


def call(url: str, path: str, body: dict | None = None) -> dict:
    headers = {"Content-Type": "application/json"}
    token_file = pathlib.Path(os.path.expanduser(os.environ.get("LESSON_TOKEN_FILE", "")))
    if os.environ.get("LESSON_TOKEN_FILE") and token_file.is_file():       # a writer with no token needs none
        headers["Authorization"] = "Bearer " + token_file.read_text().strip()
    req = urllib.request.Request(url + path, data=None if body is None else json.dumps(body).encode(), headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        sys.exit(f"{path}: {e.code} {e.read().decode()[:300]}")
    except urllib.error.URLError as e:
        sys.exit(f"{path}: {e.reason}")


def panel_data(url: str, panel: str) -> dict:
    for p in call(url, "/api/lessons/state")["panels"]:
        if p["id"] == panel:
            return p.get("data") or {}
    sys.exit(f"no panel {panel} in the running lesson")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--url", default=DEFAULT_URL)
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("list")
    ex = sub.add_parser("example"); ex.add_argument("widget")
    put = sub.add_parser("put")
    put.add_argument("widget"); put.add_argument("--panel", required=True)
    put.add_argument("--tab", default="Info"); put.add_argument("--title")
    put.add_argument("--order", type=int, default=0)
    put.add_argument("--data", help="JSON file, or - for stdin; the widget's example when omitted")
    rs = sub.add_parser("reset"); rs.add_argument("--panel", required=True)
    rm = sub.add_parser("remove"); rm.add_argument("--panel", required=True)
    a = ap.parse_args()

    if a.cmd == "list":
        for n in names():
            first = (HERE / "widgets" / f"{n}.html").read_text().split("-->")[0].replace("<!--", "").strip().splitlines()[0]
            print(f"{n:10} {first}")
    elif a.cmd == "example":
        print((HERE / "examples" / f"{a.widget}.json").read_text(), end="")
    elif a.cmd == "put":
        raw = sys.stdin.read() if a.data == "-" else (pathlib.Path(a.data) if a.data else HERE / "examples" / f"{a.widget}.json").read_text()
        op = {"op": "set", "id": a.panel, "tab": a.tab, "title": a.title or a.panel, "widget": "html",
              "order": a.order, "html": build(a.widget), "data": json.loads(raw)}
        print(call(a.url, "/api/lessons/narrate", {"panels": [op]}))
    elif a.cmd == "reset":
        data = panel_data(a.url, a.panel)
        data["nonce"] = int(time.time() * 1000)
        print(call(a.url, "/api/lessons/panels", {"ops": [{"op": "patch", "id": a.panel, "data": data}]}))
    elif a.cmd == "remove":
        print(call(a.url, "/api/lessons/panels", {"ops": [{"op": "remove", "id": a.panel}]}))


if __name__ == "__main__":
    main()
