"""```typst figures: a Typst source in, a cleaned SVG out, drawn in a sandbox.

POST /api/typst/render {source, theme} answers {svg, cached, version}, or {detail} with a status that
says what went wrong: 400 for a body or theme it cannot use, 413 for a source over the cap, 422 for
a source that does not compile (detail is Typst's message, trimmed), 503 when the renderer is not
installed or is busy, 504 when the compile ran past its time.

Typst is a programming language, so the source is treated as hostile. The checks are layered, and
the strongest is the last:
  1. Only packages named in typst.lock (fletcher, chronos, cetz) may be imported. A source that names
     anything else is refused before it compiles, with a message that says what is available.
  2. The compile runs under bubblewrap with every namespace unshared (so no network), the typst binary,
     the package cache and a root holding only main.typ and house.typ mounted read-only, nothing
     writable, a wall-clock limit, and an address-space limit. A package the source builds the name of
     at run time ("@preview/" + ...) meets the read-only cache, which holds only the pinned packages,
     and has no network to fetch more.
  3. The SVG that comes back is rebuilt from an allowlist of drawing elements and attributes before it
     is cached or sent, and the page cleans it again before mounting it (diagrams.js).

house.typ (next to this file) is put in front of every source: the theme colours and the figure
helpers. Results are cached on disk by sha256 of the source, the theme's colours, the Typst version,
the package lock and house.typ, so a changed theme, template or pin never serves a stale drawing.

Installing the renderer needs the network once: tools/typst_seed.py (pinned and hash-checked).
"""
from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import selectors
import shutil
import signal
import subprocess
import tempfile
import threading
import time
import xml.etree.ElementTree as ET
from collections import OrderedDict
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel

import siteconfig

from . import registry

log = logging.getLogger("vessel-writer.typst")

HERE = Path(__file__).resolve().parent / "typst"
TOKENS_CSS = Path(__file__).resolve().parent.parent.parent / "static" / "tokens.css"
LOCK = json.loads((HERE / "typst.lock").read_text())
HOUSE = (HERE / "house.typ").read_text()

HOME = Path(os.path.expanduser(os.environ.get("WRITER_TYPST_HOME") or "~/.local/share/vessel-writer/typst"))
VERSION = LOCK["typst"]["version"]
BINARY = Path(os.path.expanduser(os.environ.get("WRITER_TYPST_BIN") or str(HOME / VERSION / "typst")))
PACKAGES = Path(os.path.expanduser(os.environ.get("WRITER_TYPST_PACKAGES") or str(HOME / "packages")))
BWRAP = os.environ.get("WRITER_TYPST_BWRAP") or shutil.which("bwrap") or ""
PRLIMIT = shutil.which("prlimit") or ""

MAX_SOURCE = int(os.environ.get("WRITER_TYPST_MAX_SOURCE", 20 * 1024))        # bytes of source
MAX_SVG = int(os.environ.get("WRITER_TYPST_MAX_SVG", 2 * 1024 * 1024))        # bytes of drawing
TIMEOUT = float(os.environ.get("WRITER_TYPST_TIMEOUT", 5))                    # seconds, wall clock
MEMORY = int(os.environ.get("WRITER_TYPST_MEMORY_MB", 1536)) * 1024 * 1024    # address space, bytes
PARALLEL = int(os.environ.get("WRITER_TYPST_PARALLEL", 2))                    # compiles at once
CACHE_DIR = Path(os.environ.get("WRITER_TYPST_CACHE") or str(siteconfig.STATE_DIR / "typst-cache"))
CACHE_CAP = int(os.environ.get("WRITER_TYPST_CACHE_MB", 64)) * 1024 * 1024
ERROR_CAP = 800                                                                 # characters of Typst's message
PREFIX = '#import "house.typ": *; #show: house\n'                               # one line: errors shift by one
PREFIX_LINES = PREFIX.count("\n")

# what a source may import: @preview packages from the lock that are marked for authors
ALLOWED = {(p["name"], p["version"]) for p in LOCK["packages"] if p.get("user")}
PACKAGE_REF = re.compile(r'"@([A-Za-z0-9_-]+)/([A-Za-z0-9_-]+)(?::([A-Za-z0-9._-]*))?')

COLOUR_KEYS = ["paper", "ink", "ink-soft", "heading", "link", "code", "quote", "line"] + [f"dia-{i}" for i in range(1, 7)]


class FigureError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status, self.message = status, message


# --- the theme's colours -------------------------------------------------------------------------
_palettes = {"mtime": None, "themes": {}}
_palette_lock = threading.Lock()


def _hex(value: str) -> str | None:
    v = value.strip().lower()
    m = re.fullmatch(r"#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})", v)
    if m:
        h = m.group(1)
        return "#" + ("".join(c * 2 for c in h) if len(h) == 3 else h)
    m = re.fullmatch(r"rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)", v)
    if m:
        r, g, b = (min(255, int(x)) for x in m.groups()[:3])
        alpha = "" if m.group(4) is None else f"{round(min(1.0, float(m.group(4))) * 255):02x}"
        return f"#{r:02x}{g:02x}{b:02x}{alpha}"
    return None


def themes() -> dict[str, dict[str, str]]:
    """Every theme in static/tokens.css as the colour inputs a compile gets. "light" is the default
    palette; the others are the :root[data-theme="..."] blocks, filled in from the default where one
    does not say."""
    mtime = TOKENS_CSS.stat().st_mtime_ns
    with _palette_lock:
        if _palettes["mtime"] == mtime:
            return _palettes["themes"]
        css = re.sub(r"/\*.*?\*/", "", TOKENS_CSS.read_text(), flags=re.S)
        blocks: dict[str, dict[str, str]] = {}
        for m in re.finditer(r':root(?:\[data-theme="([\w-]+)"\])?\s*\{([^}]*)\}', css):
            name = m.group(1) or "light"
            for decl in m.group(2).split(";"):
                key, _, value = decl.partition(":")
                key = key.strip()
                if key.startswith("--") and key[2:] in COLOUR_KEYS and _hex(value):
                    blocks.setdefault(name, {})[key[2:]] = _hex(value)
        base = blocks.get("light", {})
        out = {name: {**base, **vals} for name, vals in blocks.items()}
        out = {n: p for n, p in out.items() if all(k in p for k in COLOUR_KEYS)}
        _palettes.update(mtime=mtime, themes=out)
        return out


# --- before compiling ----------------------------------------------------------------------------
def check_source(source: str) -> None:
    if len(source.encode()) > MAX_SOURCE:
        raise FigureError(413, f"the figure's source is over the {MAX_SOURCE // 1024} KB limit")
    if not source.strip():
        raise FigureError(422, "the figure is empty")
    for m in PACKAGE_REF.finditer(source):
        ns, name, version = m.groups()
        if ns != "preview" or (name, version) not in ALLOWED:
            have = ", ".join(f"@preview/{n}:{v}" for n, v in sorted(ALLOWED))
            raise FigureError(422, f'package "@{ns}/{name}:{version or ""}" is not available here. '
                                   f"Only these can be imported: {have}. The figure helpers in house.typ need no import.")


def available() -> str | None:
    """Why figures cannot be drawn, or None when they can."""
    if not BWRAP:
        return "typst figures need bubblewrap (bwrap) on the server"
    if not BINARY.is_file():
        return "typst is not installed here (run tools/typst_seed.py)"
    if not (PACKAGES / "preview").is_dir():
        return "the typst package cache is not seeded (run tools/typst_seed.py)"
    return None


def _inputs(theme: str) -> dict[str, str]:
    known = themes()
    if theme not in known:
        raise FigureError(400, f"unknown theme {theme!r}; one of {', '.join(sorted(known))}")
    return known[theme]


_lock_digest = hashlib.sha256(json.dumps(LOCK, sort_keys=True).encode()).hexdigest()
_house_digest = hashlib.sha256((PREFIX + HOUSE).encode()).hexdigest()
SANITIZER = "1"      # bumped when sanitize_svg changes what it lets through


def cache_key(source: str, theme: str, version: str = VERSION, lock: str = _lock_digest, house: str = _house_digest) -> str:
    colours = json.dumps(_inputs(theme), sort_keys=True)
    parts = [source, colours, version, lock, house, SANITIZER]
    return hashlib.sha256("\0".join(parts).encode()).hexdigest()


# --- the cache -----------------------------------------------------------------------------------
_cache_lock = threading.Lock()
_errors: "OrderedDict[str, str]" = OrderedDict()      # a source that fails keeps failing; remember it, in memory only
ERROR_ENTRIES = 256


def cache_get(key: str) -> str | None:
    path = CACHE_DIR / f"{key}.svg"
    try:
        text = path.read_text()
        os.utime(path)          # the least recently used goes first when the cache is full
        return text
    except OSError:
        return None


def cache_put(key: str, svg: str) -> None:
    try:
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        with _cache_lock:
            tmp = CACHE_DIR / f".{key}.part"
            tmp.write_text(svg)
            os.replace(tmp, CACHE_DIR / f"{key}.svg")
            _evict()
    except OSError as exc:
        log.warning("typst cache not written (%s)", exc)


def _evict() -> None:
    files = []
    for p in CACHE_DIR.glob("*.svg"):
        try:
            st = p.stat()
            files.append((st.st_mtime, st.st_size, p))
        except OSError:
            pass
    total = sum(f[1] for f in files)
    if total <= CACHE_CAP:
        return
    for _, size, p in sorted(files):
        if total <= CACHE_CAP * 0.8:
            break
        p.unlink(missing_ok=True)
        total -= size


# --- the SVG that comes back ---------------------------------------------------------------------
SVG_NS = "http://www.w3.org/2000/svg"
XLINK_NS = "http://www.w3.org/1999/xlink"
XML_NS = "http://www.w3.org/XML/1998/namespace"
TAGS = set("svg g defs symbol use path rect circle ellipse line polyline polygon text tspan image "
           "clipPath mask pattern linearGradient radialGradient stop title desc".split())
ATTRS = set("id class viewBox width height x y x1 x2 y1 y2 dx dy cx cy r rx ry fx fy d points transform "
            "fill fill-opacity fill-rule stroke stroke-width stroke-opacity stroke-dasharray stroke-dashoffset "
            "stroke-linecap stroke-linejoin stroke-miterlimit opacity clip-rule clip-path mask orient overflow "
            "preserveAspectRatio font-family font-size font-weight font-style text-anchor dominant-baseline "
            "baseline-shift letter-spacing textLength lengthAdjust visibility display offset stop-color stop-opacity "
            "gradientUnits gradientTransform spreadMethod patternUnits patternContentUnits patternTransform "
            "clipPathUnits maskUnits maskContentUnits vector-effect shape-rendering text-rendering "
            "xml:space href xlink:href".split())
DATA_IMAGE = re.compile(r"^data:image/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=\s]*$")
LOCAL_REF = re.compile(r"^#[\w.:-]+$")
BAD_VALUE = re.compile(r"javascript:|vbscript:|data:|@import|expression\s*\(", re.I)
URL_REF = re.compile(r"url\(\s*['\"]?([^'\")\s]*)", re.I)


def _escape(text: str, attr: bool = False) -> str:
    text = text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    return text.replace('"', "&quot;") if attr else text


def _local(tag: str) -> tuple[str, str]:
    ns, _, name = tag[1:].partition("}") if tag.startswith("{") else ("", "", tag)
    return ns, name


def _attr_name(key: str) -> str | None:
    if key.startswith("{"):
        ns, name = _local(key)
        return {XLINK_NS: "xlink:", XML_NS: "xml:"}.get(ns, "?") + name
    return key


def _clean(el: ET.Element, tag: str, out: list[str]) -> None:
    attrs = []
    for key, value in el.attrib.items():
        name = _attr_name(key)
        if name not in ATTRS or name.startswith("on"):
            continue
        if name in ("href", "xlink:href"):
            if not ((tag == "use" and LOCAL_REF.match(value.strip())) or (tag == "image" and DATA_IMAGE.match(value.strip()))):
                continue
        elif BAD_VALUE.search(value) or any(not m.startswith("#") for m in URL_REF.findall(value)):
            continue
        attrs.append(f' {name}="{_escape(value, True)}"')
    out.append(f"<{tag}{''.join(attrs)}>")
    if tag in ("text", "tspan", "title", "desc") and el.text:
        out.append(_escape(el.text))
    _children(el, out, tag)
    out.append(f"</{tag}>")


def _children(el: ET.Element, out: list[str], tag: str) -> None:
    for child in el:
        ns, name = _local(child.tag) if isinstance(child.tag, str) else ("", "")
        if ns == SVG_NS and name == "a":        # a link does not survive; its drawing does
            _children(child, out, tag)
        elif ns == SVG_NS and name in TAGS:
            _clean(child, name, out)
        if tag in ("text", "tspan") and child.tail:
            out.append(_escape(child.tail))


def sanitize_svg(text: str) -> str:
    """The drawing rebuilt from an allowlist: only drawing elements and attributes, no script, style,
    foreignObject, event handler or animation, and no reference that leaves the document (a <use> may
    point at an id here, an <image> may carry a data: raster, nothing else may load anything)."""
    if re.search(r"<!\s*(DOCTYPE|ENTITY)", text, re.I) or "<?xml-stylesheet" in text:
        raise FigureError(422, "the drawing carried a DTD or stylesheet, which is refused")
    try:
        root = ET.fromstring(text)
    except ET.ParseError as exc:
        raise FigureError(422, f"typst's drawing was not valid SVG ({exc})")
    ns, name = _local(root.tag)
    if ns != SVG_NS or name != "svg":
        raise FigureError(422, "typst's drawing was not an SVG")
    out: list[str] = []
    _clean(root, "svg", out)
    out[0] = out[0][:-1] + f' xmlns="{SVG_NS}" xmlns:xlink="{XLINK_NS}">'
    return "".join(out)


# --- the sandboxed compile -----------------------------------------------------------------------
def _argv(workdir: str, inputs: dict[str, str]) -> list[str]:
    typst = ["/typst", "compile", "--root", "/work", "--ignore-system-fonts", "--package-cache-path", "/pkgs",
             "--package-path", "/pkgs", "--diagnostic-format", "short", "--format", "svg", "--pages", "1"]
    for key in COLOUR_KEYS:
        typst += ["--input", f"{key}={inputs[key]}"]
    typst += ["main.typ", "-"]
    sandbox = [BWRAP, "--unshare-all", "--die-with-parent", "--new-session", "--clearenv",
               "--ro-bind", str(BINARY), "/typst", "--ro-bind", str(PACKAGES), "/pkgs", "--ro-bind", workdir, "/work",
               "--chdir", "/work", "--setenv", "RUST_BACKTRACE", "0"]
    limit = [PRLIMIT, f"--as={MEMORY}", "--core=0"] if PRLIMIT else []
    return limit + sandbox + typst


def _run(argv: list[str], timeout: float, cap: int) -> tuple[int, bytes, bytes]:
    """The command's exit code, stdout and stderr. Killed, with its whole process group, when it runs past
    the time or writes more than cap bytes to stdout."""
    proc = subprocess.Popen(argv, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                            start_new_session=True)
    sel = selectors.DefaultSelector()
    sel.register(proc.stdout, selectors.EVENT_READ, "out")
    sel.register(proc.stderr, selectors.EVENT_READ, "err")
    bufs = {"out": bytearray(), "err": bytearray()}
    deadline = time.monotonic() + timeout

    def kill():
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        proc.wait()

    try:
        while sel.get_map():
            left = deadline - time.monotonic()
            if left <= 0:
                kill()
                raise FigureError(504, f"the figure took longer than {timeout:g} seconds to compile and was stopped")
            for key, _ in sel.select(left):
                chunk = os.read(key.fd, 65536)
                if not chunk:
                    sel.unregister(key.fileobj)
                    continue
                bufs[key.data] += chunk
                if (key.data == "out" and len(bufs["out"]) > cap) or len(bufs["err"]) > 256 * 1024:
                    kill()
                    raise FigureError(422, "the figure's drawing is too large")
        left = deadline - time.monotonic()
        try:
            proc.wait(timeout=max(left, 0.01))
        except subprocess.TimeoutExpired:
            kill()
            raise FigureError(504, f"the figure took longer than {timeout:g} seconds to compile and was stopped")
    finally:
        sel.close()
        for f in (proc.stdout, proc.stderr):
            f.close()
        if proc.poll() is None:
            kill()
    return proc.returncode, bytes(bufs["out"]), bytes(bufs["err"])


def _explain(stderr: str) -> str:
    """Typst's short diagnostics, with line numbers as the author wrote them (the preamble is line 0)
    and the message kept to a few lines."""
    lines = []
    for raw in stderr.splitlines():
        m = re.match(r"^main\.typ:(\d+):(\d+): (.*)$", raw)
        if m:
            raw = f"line {max(int(m.group(1)) - PREFIX_LINES, 1)}:{m.group(2)}: {m.group(3)}"
        else:
            m = re.match(r"^house\.typ:\d+:\d+: (.*)$", raw)
            if m:
                raw = f"house.typ: {m.group(1)}"
        lines.append(raw.strip())
    text = "\n".join(l for l in lines if l)
    text = text.replace("failed to download package (OpenSSL error)", "package not available (only the pinned packages are installed)")
    if "memory allocation of" in text:
        return "the figure needed too much memory to compile"
    if len(text) > ERROR_CAP:
        text = text[:ERROR_CAP].rsplit("\n", 1)[0] + "\n..."
    return "\n".join(text.splitlines()[:8]) or "typst could not compile this figure"


_slots = threading.BoundedSemaphore(PARALLEL)


def compile_svg(source: str, theme: str) -> str:
    """The cleaned SVG for a source, drawn now. Raises FigureError."""
    why = available()
    if why:
        raise FigureError(503, why)
    inputs = _inputs(theme)
    if not _slots.acquire(timeout=TIMEOUT):
        raise FigureError(503, "the figure renderer is busy, try again in a moment")
    try:
        with tempfile.TemporaryDirectory(prefix="typst-fig-") as work:
            Path(work, "main.typ").write_text(PREFIX + source)
            Path(work, "house.typ").write_text(HOUSE)
            code, out, err = _run(_argv(work, inputs), TIMEOUT, MAX_SVG)
    finally:
        _slots.release()
    if code != 0 or not out:
        raise FigureError(422, _explain(err.decode("utf-8", "replace")))
    return sanitize_svg(out.decode("utf-8", "replace"))


def render(source: str, theme: str) -> tuple[str, bool]:
    """(svg, whether it came from the cache). Raises FigureError."""
    check_source(source)
    key = cache_key(source, theme)
    svg = cache_get(key)
    if svg is not None:
        return svg, True
    if key in _errors:
        raise FigureError(422, _errors[key])
    try:
        svg = compile_svg(source, theme)
    except FigureError as exc:
        if exc.status == 422:
            _errors[key] = exc.message
            while len(_errors) > ERROR_ENTRIES:
                _errors.popitem(last=False)
        raise
    cache_put(key, svg)
    return svg, False


# --- the endpoint --------------------------------------------------------------------------------
router = APIRouter()


class RenderBody(BaseModel):
    source: str
    theme: str = "light"


@router.post("/api/typst/render")
async def render_route(request: Request):
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > MAX_SOURCE * 4 + 1024:
        raise HTTPException(413, f"the figure's source is over the {MAX_SOURCE // 1024} KB limit")
    raw = await request.body()
    if len(raw) > MAX_SOURCE * 4 + 1024:
        raise HTTPException(413, f"the figure's source is over the {MAX_SOURCE // 1024} KB limit")
    try:
        body = RenderBody(**json.loads(raw))
    except (ValueError, TypeError):
        raise HTTPException(400, 'send JSON like {"source": "...", "theme": "light"}')
    try:
        svg, cached = await run_in_threadpool(render, body.source, body.theme)
    except FigureError as exc:
        raise HTTPException(exc.status, exc.message)
    return {"svg": svg, "cached": cached, "version": VERSION}


registry.route(router)
