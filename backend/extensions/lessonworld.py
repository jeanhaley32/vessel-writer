"""The world's source file: read, check, compile, save with a backup.

The explorer's map is authored as one JSON file (see lesson-widgets/world.py), shared by every
instance that plays the world. The map editor reads and writes it through here. A save is checked
first, refused if the file changed since the editor loaded it, and keeps a numbered copy of what it
replaces, so an edit can always be undone from disk.

Config: LESSON_WORLD (default world.json beside the lesson script), LESSON_WORLD_PANEL (default campus).
"""
from __future__ import annotations

import json
import os
import sys
import tempfile
import threading
import time
from pathlib import Path

from . import lessonscript

WIDGETS = Path(__file__).resolve().parent.parent.parent / "lesson-widgets"

BACKUPS_KEPT = 30
SOURCE_CAP = 200 * 1024
PANEL_CAP = 160 * 1024      # the page's cap on a panel's data (lessons.PANEL_DATA_CAP is this), measured as the page does
_lock = threading.Lock()    # one writer at a time, held across a check of the version, the change and the write; with
                            # lessonscript.file_lock too, as another instance may share this world folder
HTML_CAP = 64 * 1024


def _compiler():
    """The compiler the command-line tool uses. Imported when first needed, so a checkout without the
    widgets folder still runs everything but the editor."""
    if str(WIDGETS) not in sys.path:
        sys.path.insert(0, str(WIDGETS))
    import world
    return world


def path() -> Path:
    return Path(os.path.expanduser(os.environ.get("LESSON_WORLD") or lessonscript.SCRIPT.parent / "world.json"))


def panel_id() -> str:
    return os.environ.get("LESSON_WORLD_PANEL") or "campus"


def version() -> str:
    try:
        return str(path().stat().st_mtime_ns)
    except OSError:
        return ""


def read() -> dict:
    return json.loads(path().read_text())


def check(source) -> list[str]:
    """Problems with a world, or an empty list. Never raises on bad input."""
    if not isinstance(source, dict):
        return ["the world must be an object"]
    if len(json.dumps(source)) > SOURCE_CAP:
        return [f"the world is over {SOURCE_CAP // 1024} KB"]
    try:
        problems = _compiler().validate(source)
        if not problems:
            size = compiled_size(source)
            if size > PANEL_CAP:
                problems.append(f"the compiled world is {size} bytes, {size - PANEL_CAP} over the page's cap of {PANEL_CAP}; "
                                "make a floor smaller")
        return problems
    except (KeyError, TypeError, ValueError, IndexError, ImportError, SystemExit) as exc:
        return [f"the world could not be compiled ({exc})"]


def compiled(source: dict) -> dict:
    return _compiler().compile_world(source)


def compiled_size(source: dict) -> int:
    """The compiled world's size as the page measures a panel's data: the length of its JSON, non-ASCII escaped."""
    return len(json.dumps(_compiler().compile_world(source)))


class Stale(Exception):
    """The world changed since the version the writer read."""


def save(source: dict, expect: str | None = None) -> None:
    """Write the world atomically, keeping the previous file as a numbered backup beside it. With expect, refuse (Stale)
    if the file is no longer that version."""
    with _lock, lessonscript.file_lock(path()):
        if expect is not None and expect != version():
            raise Stale(path().name)
        _write(source)


def edit(change, expect: str | None = None, before_write=None, after_write=None) -> dict:
    """Read the world, change it with change(world) -> world, and write it, under one lock, so writers at the same time all
    land. With expect, refuse (Stale) if the file is no longer that version. change may raise; then nothing is written.
    before_write() runs once the change is known good, and its result goes to after_write(world, result) once the world is
    written, or to after_write(None, result) if writing failed, all still under the lock. Returns the world as written."""
    with _lock, lessonscript.file_lock(path()):
        if expect and expect != version():
            raise Stale(path().name)
        after = change(read())
        made = before_write() if before_write else None
        try:
            _write(after)
        except BaseException:
            if after_write:
                after_write(None, made)
            raise
        if after_write:
            after_write(after, made)
        return after


def _write(source: dict) -> None:
    target = path()
    if target.exists():
        backups = target.with_name(target.name + ".bak")
        backups.mkdir(exist_ok=True)
        (backups / f"{time.strftime('%Y%m%d-%H%M%S')}-{time.time_ns() % 10**9:09d}.json").write_bytes(target.read_bytes())
        for old in sorted(backups.iterdir())[:-BACKUPS_KEPT]:
            old.unlink()
    fd, tmp = tempfile.mkstemp(dir=target.parent, prefix=f".{target.name}.", suffix=".tmp")
    with os.fdopen(fd, "w") as f:
        f.write(json.dumps(source, indent=1, ensure_ascii=False) + "\n")
    os.replace(tmp, target)


def explorer_html() -> str:
    html = (WIDGETS / "widgets" / "_base.html").read_text() + (WIDGETS / "widgets" / "explorer.html").read_text()
    if len(html.encode()) > HTML_CAP:
        raise ValueError("the explorer widget is over the page's limit")
    return html
