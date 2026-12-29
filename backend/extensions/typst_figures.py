"""```typst figures: a Typst source in, a cleaned SVG out, drawn in a sandbox.

POST /api/typst/render {source, theme} answers {svg, cached, version}, or {detail} with a status that
says what went wrong: 400 for a body or theme it cannot use, 413 for a source over the cap, 422 for
a source that does not compile (detail is Typst's message, trimmed), 503 when the renderer is not
installed or is busy, 504 when the compile ran past its time. With {parts: true} the drawing is one for the
flowchart editor: the flow helper marks each box and arrow in it (house.typ, `_parts`), with numbers in stroke
attributes the cleaner lets through as it does any other, so nothing is sent beside the SVG.

Typst is a programming language, so the source is treated as hostile. The checks are layered, and
the strongest is the last:
  1. Only packages named in typst.lock (fletcher, chronos, cetz) may be imported. A source that names
     anything else is refused before it compiles, with a message that says what is available.
  2. The compile runs in an OS sandbox: bubblewrap on Linux, sandbox-exec on macOS (never unsandboxed;
     a machine with neither refuses with a 503). Either way there is no network, the typst binary, the
     package cache and a root holding only main.typ and house.typ (for a blueprint figure: main.typ,
     blueprint.typ and plan.json, see blueprint.py) are readable, nothing is writable,
     and there is a wall-clock limit and a memory limit. A package the source builds the name of at
     run time ("@preview/" + ...) meets the read-only cache, which holds only the pinned packages, and
     has no network to fetch more.
       Linux: bubblewrap unshares every namespace and mounts the three things read-only; prlimit caps
       the address space.
       macOS: sandbox-exec runs the SBPL profile below, which denies everything and then allows reading
       those three things and what dyld needs. macOS cannot cap memory with a limit (RLIMIT_AS and
       RLIMIT_DATA are not enforced there), so the server polls the compile's resident size and kills it
       over the cap: a real limit, but a poll, so a spike between two looks can overshoot it.
  3. The SVG that comes back is rebuilt from an allowlist of drawing elements and attributes before it
     is cached or sent, and the page cleans it again before mounting it (diagrams.js).

house.typ (next to this file) is put in front of every source: the theme colours and the figure
helpers. Results are cached on disk by sha256 of the source, the theme's colours, the Typst version,
the package lock and house.typ, so a changed theme, template or pin never serves a stale drawing.

A source that names a component kit (typst_kits.py) is compiled with that kit's text in the root as one more
file, held to the same size and packages as the source and part of the cache key.

Installing the renderer needs the network once: tools/typst_seed.py (pinned and hash-checked, the
binary chosen for this machine's platform).
"""
from __future__ import annotations

import hashlib
import json
import logging
import math
import os
import platform
import re
import resource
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
from . import typst_kits as kits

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
SANDBOX_EXEC = (os.environ.get("WRITER_TYPST_SANDBOX_EXEC") or shutil.which("sandbox-exec")
                or ("/usr/bin/sandbox-exec" if os.access("/usr/bin/sandbox-exec", os.X_OK) else ""))
PS = shutil.which("ps") or ""

MAX_SOURCE = int(os.environ.get("WRITER_TYPST_MAX_SOURCE", 20 * 1024))        # bytes of source
MAX_SVG = int(os.environ.get("WRITER_TYPST_MAX_SVG", 2 * 1024 * 1024))        # bytes of drawing
TIMEOUT = float(os.environ.get("WRITER_TYPST_TIMEOUT", 5))                    # seconds, wall clock
MEMORY = int(os.environ.get("WRITER_TYPST_MEMORY_MB", 1536)) * 1024 * 1024    # bytes: address space on Linux, resident set on macOS
MEMORY_POLL = 0.1                                                               # seconds between looks at the resident size (macOS)
PARALLEL = int(os.environ.get("WRITER_TYPST_PARALLEL", 2))                    # compiles at once
CACHE_DIR = Path(os.environ.get("WRITER_TYPST_CACHE") or str(siteconfig.STATE_DIR / "typst-cache"))
CACHE_CAP = int(os.environ.get("WRITER_TYPST_CACHE_MB", 64)) * 1024 * 1024
ERROR_CAP = 800                                                                 # characters of Typst's message
PREFIX = '#import "house.typ": *; #show: house\n'                               # one line: errors shift by one
KIT_PREFIX = '#import "house.typ": *; #import "kits.typ": flow; #show: house\n'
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
    check_packages(source)


def check_kit(name: str, text: str) -> None:
    """A kit's text is held to what a figure's source is."""
    if len(text.encode()) > MAX_SOURCE:
        raise FigureError(413, f'the kit "{name}" is over the {MAX_SOURCE // 1024} KB limit')
    try:
        check_packages(text)
    except FigureError as exc:
        raise FigureError(exc.status, f'kit "{name}": {exc.message}')


def check_packages(source: str) -> None:
    for m in PACKAGE_REF.finditer(source):
        ns, name, version = m.groups()
        if ns != "preview" or (name, version) not in ALLOWED:
            have = ", ".join(f"@preview/{n}:{v}" for n, v in sorted(ALLOWED))
            raise FigureError(422, f'package "@{ns}/{name}:{version or ""}" is not available here. '
                                   f"Only these can be imported: {have}. The figure helpers in house.typ need no import.")


def _system() -> str:
    return platform.system()


def sandbox_kind() -> str:
    """"sandbox-exec" on macOS, "bwrap" everywhere else (where it is then required)."""
    return "sandbox-exec" if _system() == "Darwin" else "bwrap"


def available() -> str | None:
    """Why figures cannot be drawn, or None when they can."""
    if sandbox_kind() == "sandbox-exec":
        if not SANDBOX_EXEC:
            return "typst figures need sandbox-exec (it ships with macOS, in /usr/bin) on the server"
        if not PS:
            return "typst figures need ps on the server, to hold a compile to its memory limit"
    elif not BWRAP:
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


def cache_key(source: str, theme: str, version: str = VERSION, lock: str = _lock_digest, house: str = _house_digest, parts: bool = False,
              kit_files: dict[str, str] | None = None) -> str:
    colours = json.dumps(_inputs(theme), sort_keys=True)
    fields = [source, colours, version, lock, house, SANITIZER] + (["parts"] if parts else [])
    if kit_files:
        fields += ["kits", json.dumps(kit_files, sort_keys=True)]
    return hashlib.sha256("\0".join(fields).encode()).hexdigest()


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
def _typst_args(typst: str, root: str, packages: str, inputs: dict[str, str], query: str | None = None) -> list[str]:
    """To draw main.typ, or with query to print that expression about it as JSON."""
    args = [typst, "compile" if query is None else "eval", "--root", root, "--ignore-system-fonts", "--package-cache-path", packages,
            "--package-path", packages, "--diagnostic-format", "short"]
    if query is None:
        args += ["--format", "svg", "--pages", "1"]
    for key in COLOUR_KEYS:
        args += ["--input", f"{key}={inputs[key]}"]
    if "parts" in inputs:
        args += ["--input", "parts=1"]
    return args + (["main.typ", "-"] if query is None else ["--in", "main.typ", query])


def _argv_linux(workdir: str, inputs: dict[str, str], query: str | None = None) -> list[str]:
    typst = _typst_args("/typst", "/work", "/pkgs", inputs, query)
    sandbox = [BWRAP, "--unshare-all", "--die-with-parent", "--new-session", "--clearenv",
               "--ro-bind", str(BINARY), "/typst", "--ro-bind", str(PACKAGES), "/pkgs", "--ro-bind", workdir, "/work",
               "--chdir", "/work", "--setenv", "RUST_BACKTRACE", "0"]
    limit = [PRLIMIT, f"--as={MEMORY}", "--core=0"] if PRLIMIT else []
    return limit + sandbox + typst


# The macOS sandbox profile (SBPL, for sandbox-exec). It starts from "deny everything" and allows only
# what a typst compile needs, which is the same three things bubblewrap mounts plus what dyld wants:
#   process-exec          the typst binary, which sandbox-exec execs once the profile is applied. No
#                         process-fork: typst uses threads, so a compile that tries to fork is refused.
#   file-read*            the binary; the package cache; the temp root (main.typ and house.typ only);
#                         /usr/lib (dyld, libSystem, libiconv) and /System/Library (CoreFoundation,
#                         CoreServices, Security, which the typst binary links), and the paths the dyld
#                         shared cache can live at (/private/var/db/dyld, older systems; the Cryptex
#                         under /System/Volumes/Preboot, Ventura and later); /dev/null, /dev/urandom;
#                         and the root directory itself, a literal "/" and not a subpath: without it every
#                         compile aborts at startup (SIGABRT, empty stderr) on a real Mac, Darwin 25.6, arm64.
#   file-map-executable   the binary and those system directories: dyld maps code from them.
#   file-read-metadata    stat of any path, no contents. Resolving the working directory and the
#                         binary's own path walks parents that are not otherwise listed. It tells a
#                         source that a path exists, never what is in it, and typst's own file access is
#                         confined to --root before it reaches the OS.
#   sysctl-read           thread count and page size, which Rust's std and dyld ask for.
#   file-write*           nothing, but /dev/null. The SVG comes back on stdout, as on Linux.
#   network*              nothing. No mach-lookup, no signals, no process-info either.
# Paths arrive as -D parameters ((param "BIN")), never spliced into this text. Later rules win in SBPL,
# so the denies that must hold come after the allows. If a Mac refuses to compile, the denials are in the
# system log: log show --last 1m --predicate 'sender == "Sandbox"' (see docs/typst-figures.md).
SANDBOX_PROFILE = """(version 1)
(deny default)
(allow process-exec (literal (param "BIN")))
(allow file-read*
  (literal (param "BIN"))
  (subpath (param "PKGS"))
  (subpath (param "WORK"))
  (subpath "/usr/lib")
  (subpath "/System/Library")
  (subpath "/private/var/db/dyld")
  (subpath "/System/Volumes/Preboot/Cryptexes")
  (literal "/")
  (literal "/dev/null")
  (literal "/dev/urandom"))
(allow file-map-executable
  (literal (param "BIN"))
  (subpath "/usr/lib")
  (subpath "/System/Library")
  (subpath "/System/Volumes/Preboot/Cryptexes"))
(allow file-read-metadata)
(allow sysctl-read)
(deny file-write*)
(allow file-write* (literal "/dev/null"))
(deny network*)
"""


def _real(path: str | Path) -> str:
    """sandbox-exec matches real paths: /var/folders is /private/var/folders on a Mac."""
    return os.path.realpath(str(path))


def _argv_darwin(workdir: str, inputs: dict[str, str], query: str | None = None) -> list[str]:
    binary, packages, work = _real(BINARY), _real(PACKAGES), _real(workdir)
    params = [arg for k, v in (("BIN", binary), ("PKGS", packages), ("WORK", work)) for arg in ("-D", f"{k}={v}")]
    # main.typ is relative to the working directory (_launch sets it to the root), so Typst's messages read as on Linux
    return [SANDBOX_EXEC, *params, "-p", SANDBOX_PROFILE, *_typst_args(binary, work, packages, inputs, query)]


def _argv(workdir: str, inputs: dict[str, str], query: str | None = None) -> list[str]:
    return (_argv_darwin if sandbox_kind() == "sandbox-exec" else _argv_linux)(workdir, inputs, query)


def _limits_darwin() -> None:
    """In the child, before it execs (macOS). What the kernel does enforce: no core file, and a CPU-time
    ceiling that ends a compile the server has forgotten (bubblewrap's --die-with-parent has no
    counterpart here). RLIMIT_AS and RLIMIT_DATA are not set: macOS accepts them and does not enforce them."""
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    cpu = math.ceil(TIMEOUT) * (os.cpu_count() or 1) + 5
    resource.setrlimit(resource.RLIMIT_CPU, (cpu, cpu))


def _launch(workdir: str) -> dict:
    """The keyword arguments _run needs for this platform's sandbox, beyond the command itself."""
    if sandbox_kind() == "sandbox-exec":
        return {"cwd": _real(workdir), "env": {"RUST_BACKTRACE": "0"}, "preexec_fn": _limits_darwin, "memory": MEMORY}
    return {}


def _resident_bytes(pid: int) -> int:
    """The process's resident size, 0 when it cannot be read (it has exited)."""
    try:
        out = subprocess.run([PS or "ps", "-o", "rss=", "-p", str(pid)], capture_output=True, text=True, timeout=2).stdout
        return int(out.split()[0]) * 1024
    except (OSError, ValueError, IndexError, subprocess.TimeoutExpired):
        return 0


def _run(argv: list[str], timeout: float, cap: int, memory: int | None = None, **popen) -> tuple[int, bytes, bytes]:
    """The command's exit code, stdout and stderr. Killed, with its whole process group, when it runs past
    the time or writes more than cap bytes to stdout, or (when memory is given) when its resident size
    passes that many bytes. The resident check is for platforms with no usable rlimit for it."""
    proc = subprocess.Popen(argv, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                            start_new_session=True, **popen)
    sel = selectors.DefaultSelector()
    sel.register(proc.stdout, selectors.EVENT_READ, "out")
    sel.register(proc.stderr, selectors.EVENT_READ, "err")
    bufs = {"out": bytearray(), "err": bytearray()}
    deadline = time.monotonic() + timeout
    looked = 0.0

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
            for key, _ in sel.select(min(left, MEMORY_POLL) if memory else left):
                chunk = os.read(key.fd, 65536)
                if not chunk:
                    sel.unregister(key.fileobj)
                    continue
                bufs[key.data] += chunk
                if (key.data == "out" and len(bufs["out"]) > cap) or len(bufs["err"]) > 256 * 1024:
                    kill()
                    raise FigureError(422, "the figure's drawing is too large")
            if memory and time.monotonic() - looked >= MEMORY_POLL:
                looked = time.monotonic()
                if _resident_bytes(proc.pid) > memory:
                    kill()
                    raise FigureError(422, "the figure needed too much memory to compile")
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
        kit = re.match(r"^kits/(.+)\.typ:(\d+):(\d+): (.*)$", raw)
        if m:
            raw = f"line {max(int(m.group(1)) - PREFIX_LINES, 1)}:{m.group(2)}: {m.group(3)}"
        elif kit:
            raw = f'kit "{kit.group(1)}", line {max(int(kit.group(2)) - PREFIX_LINES, 1)}:{kit.group(3)}: {kit.group(4)}'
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


def _sandboxed(files: dict[str, str], theme: str, parts: bool, query: str | None, explain) -> bytes:
    """What typst prints for main.typ in files (name -> text, the whole sandbox root). Raises FigureError."""
    why = available()
    if why:
        raise FigureError(503, why)
    inputs = {**_inputs(theme), **({"parts": "1"} if parts else {})}
    if not _slots.acquire(timeout=TIMEOUT):
        raise FigureError(503, "the figure renderer is busy, try again in a moment")
    try:
        with tempfile.TemporaryDirectory(prefix="typst-fig-") as work:
            for name, text in files.items():
                path = Path(work, name)
                path.parent.mkdir(exist_ok=True)
                path.write_text(text)
            code, out, err = _run(_argv(work, inputs, query), TIMEOUT, MAX_SVG, **_launch(work))
    finally:
        _slots.release()
    if code != 0 or not out:
        raise FigureError(422, (explain or _explain)(err.decode("utf-8", "replace")))
    return out


def compile_files(files: dict[str, str], theme: str, explain=None, parts: bool = False) -> str:
    """The cleaned SVG of main.typ in files, drawn now. explain turns Typst's stderr into the message of the 422.
    Raises FigureError. Blueprint figures (blueprint.py) draw through this too, with their own files."""
    return sanitize_svg(_sandboxed(files, theme, parts, None, explain).decode("utf-8", "replace"))


def query_files(files: dict[str, str], query: str):
    """The value of a Typst expression about main.typ in files, read from the same sandbox as a drawing."""
    try:
        return json.loads(_sandboxed(files, "light", False, query, None))
    except ValueError:
        raise FigureError(422, "typst's answer could not be read")


def kit_files(source: str) -> dict[str, str]:
    """The files a source's kits add to its compile: none for one that says nothing of kits."""
    named = kits.named_in(source)
    if named is None:
        return {}
    if len(named) > kits.MOST:
        raise FigureError(422, f"a figure can use at most {kits.MOST} kits")
    texts = {name: text for name in named if (text := kits.text(name)) is not None}      # flow() says which are not there
    for name, text in texts.items():
        check_kit(name, text)
    return kits.sandbox_files(texts)


def compile_svg(source: str, theme: str, parts: bool = False, extra: dict[str, str] | None = None) -> str:
    """The cleaned SVG for a source, drawn now, with a flowchart's parts marked if asked. extra: its kits' files,
    when the caller has already read them. Raises FigureError."""
    extra = kit_files(source) if extra is None else extra
    prefix = KIT_PREFIX if extra else PREFIX
    return compile_files({"main.typ": prefix + source, "house.typ": HOUSE, **extra}, theme, parts=parts)


def render(source: str, theme: str, parts: bool = False) -> tuple[str, bool]:
    """(svg, whether it came from the cache). Raises FigureError."""
    check_source(source)
    extra = kit_files(source)
    key = cache_key(source, theme, parts=parts, kit_files=extra)
    svg = cache_get(key)
    if svg is not None:
        return svg, True
    if key in _errors:
        raise FigureError(422, _errors[key])
    try:
        svg = compile_svg(source, theme, parts, extra)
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
    parts: bool = False


async def read_body(request: Request, model: type[BaseModel], like: str):
    """The request's JSON as `model`, refused before it is read when it says it is too large for any source."""
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > MAX_SOURCE * 4 + 1024:
        raise HTTPException(413, f"the figure's source is over the {MAX_SOURCE // 1024} KB limit")
    raw = await request.body()
    if len(raw) > MAX_SOURCE * 4 + 1024:
        raise HTTPException(413, f"the figure's source is over the {MAX_SOURCE // 1024} KB limit")
    try:
        return model(**json.loads(raw))
    except (ValueError, TypeError):
        raise HTTPException(400, f"send JSON like {like}")


@router.post("/api/typst/render")
async def render_route(request: Request):
    body = await read_body(request, RenderBody, '{"source": "...", "theme": "light"}')
    try:
        svg, cached = await run_in_threadpool(render, body.source, body.theme, body.parts)
    except FigureError as exc:
        raise HTTPException(exc.status, exc.message)
    return {"svg": svg, "cached": cached, "version": VERSION}


registry.route(router)
