"""Export: a document as a download, or a folder or the whole writer as a zip.

Only live documents, as they are now: nothing deleted, no earlier versions. A zip entry is named from the
stored virtual path alone, cleaned so that unpacking it can never write outside the folder it is unpacked
into, whatever the path holds. The zip is built into a temporary file (in memory until it is a few MB) and
streamed from there, so a large writer is not held whole in memory.
"""
from __future__ import annotations

import datetime
import os
import re
import tempfile
import threading
import time
import unicodedata
import zipfile
from urllib.parse import quote

from vfs import VFS, norm

MAX_DOCUMENTS = 5000
MAX_BYTES = 500 * 1024 * 1024
SPOOL_BYTES = 8 * 1024 * 1024
CHUNK = 64 * 1024
DRIVE_LETTER = re.compile(r"^[A-Za-z]:")
UNSAFE_IN_SEGMENT = re.compile(r'[\\<>:"|?*\x00-\x1f\x7f]')      # what Windows has no name with
WINDOWS_OWN = re.compile(r"(?i)(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)")
ENDING = re.compile(r"(?<=.)\.(?=\w*[a-z])\w{1,12}$", re.I)      # "Meeting 3.5" has none
UNSAFE_IN_FALLBACK = re.compile(r'[^\x20-\x7e]|["\\;%]')


class NotFound(LookupError):
    """The folder is not there."""


class TooLarge(ValueError):
    """More than one download should carry; the message says what to export instead."""


def document_name(path: str) -> str:
    name = norm(path).rsplit("/", 1)[-1]
    return with_ending(name)


def with_ending(name: str) -> str:
    return name if ENDING.search(name) else name + ".md"


def disposition(name: str) -> str:
    """An attachment header that keeps any name intact: the quoted form for old clients (ASCII, nothing that
    could end the quoted string or the header), the UTF-8 form for the rest."""
    fallback = UNSAFE_IN_FALLBACK.sub("_", name)
    return f"attachment; filename=\"{fallback}\"; filename*=UTF-8''{quote(name, safe='')}"


def _clean_segment(segment: str) -> str:
    segment = UNSAFE_IN_SEGMENT.sub("_", segment)
    if segment in ("", ".", ".."):
        return "_"
    if DRIVE_LETTER.match(segment):
        segment = f"{segment[0]}_{segment[2:]}"
    if segment[-1:] in (".", " "):      # Windows drops them, and two names become one
        segment = segment[:-1] + "_"
    if WINDOWS_OWN.match(segment):
        segment = "_" + segment
    return segment


def entry_name(*paths: str) -> str:
    """The zip entry for these virtual paths joined: relative, forward slashes, no '..', no drive letter."""
    name = "/".join(_clean_segment(s) for path in paths for s in path.split("/") if s)
    if not is_safe(name):
        raise ValueError(f"cannot name a zip entry {name!r}")
    return name


def is_safe(name: str) -> bool:
    return (bool(name) and not name.startswith("/") and "\\" not in name and "\0" not in name
            and not DRIVE_LETTER.match(name) and ".." not in name.split("/"))


def _numbered(name: str, n: int) -> str:
    folder, _, leaf = name.rpartition("/")
    stem, ext = os.path.splitext(leaf)
    return (folder + "/" if folder else "") + f"{stem} ({n}){ext}"


def _same(name: str) -> str:
    """One text for all names that a Mac or Windows takes for the same: capitals, and an accent written in two ways."""
    return unicodedata.normalize("NFC", unicodedata.normalize("NFC", name).casefold())


class _Names:
    """Entry names handed out so far. Two paths can clean to one name, so the later one is numbered. So is a file
    named as one of the `folders`, which could not be unpacked beside it; its number passes over `documents`, the
    names that others are to have."""

    def __init__(self, folders: set[str] = frozenset(), documents: set[str] = frozenset()):
        self.taken: set[str] = set()
        self.folders, self.documents = set(map(_same, folders)), set(map(_same, documents))

    def file(self, name: str) -> str:
        n, candidate = 1, name
        while (same := _same(candidate)) in self.taken or same in self.folders or (n > 1 and same in self.documents):
            n += 1
            candidate = _numbered(name, n)
        self.taken.add(same)
        return candidate

    def folder(self, name: str) -> str | None:
        if _same(name) in self.taken:
            return None
        self.taken.add(_same(name))
        return name + "/"


def _zip_time(stamp: float) -> tuple:
    local = time.localtime(stamp)[:6]
    return local if local[0] >= 1980 else (1980, 1, 1, 0, 0, 0)


def _occupied(paths: list[str]) -> set[str]:
    """Every folder with a document somewhere below it."""
    found = set()
    for path in paths:
        parts = path.split("/")[:-1]
        found.update("/".join(parts[:i]) for i in range(1, len(parts) + 1))
    return found


def _check_size(documents: list[dict]) -> None:
    if len(documents) > MAX_DOCUMENTS:
        raise TooLarge(f"{len(documents)} documents is more than one download can hold ({MAX_DOCUMENTS}); "
                       "download a smaller folder instead")


def _add_document(zf: zipfile.ZipFile, name: str, content: str, stamp: float) -> int:
    data = content.encode("utf-8")
    info = zipfile.ZipInfo(name, _zip_time(stamp))
    info.compress_type = zipfile.ZIP_DEFLATED
    info.external_attr = 0o644 << 16
    zf.writestr(info, data)
    return len(data)


def _add_folder(zf: zipfile.ZipFile, name: str) -> None:
    info = zipfile.ZipInfo(name, time.localtime()[:6])
    info.external_attr = (0o40755 << 16) | 0x10
    zf.writestr(info, b"")


def zip_name(folder: str) -> str:
    return (norm(folder).rsplit("/", 1)[-1] or everything_name()) + ".zip"


def everything_name() -> str:
    return f"writer-export-{datetime.date.today().isoformat()}"


class Busy(Exception):
    """Another zip is being built or sent; one at a time keeps a large export from being held several times over."""


_one = threading.BoundedSemaphore(1)


class Held:
    """A finished zip and the turn it holds. close() gives both back, once, however the download ends: the stream's own
    end, the response's background task after a client goes away, or an error."""

    def __init__(self, file):
        self.file, self._open, self._lock = file, True, threading.Lock()

    def close(self) -> None:
        with self._lock:
            if not self._open:
                return
            self._open = False
        try:
            self.file.close()
        finally:
            _one.release()


def build_zip(vfs: VFS, folder: str = "", spool_dir=None) -> Held:
    """build_zip_file under the one-at-a-time rule; Busy when another export holds the turn."""
    if not _one.acquire(blocking=False):
        raise Busy("another download is being prepared; try again in a moment")
    try:
        return Held(build_zip_file(vfs, folder, spool_dir))
    except BaseException:
        _one.release()
        raise


def build_zip_file(vfs: VFS, folder: str = "", spool_dir=None):
    """A zip of every live document below `folder`, or of all of them when it is empty, as an open temporary
    file at its start. The top folder inside is the folder's own name. Raises NotFound or TooLarge."""
    folder = norm(folder)
    documents = vfs.live_documents(folder)
    rows = vfs.folders_in(folder)
    if folder and not documents and folder not in rows:
        raise NotFound(folder)
    _check_size(documents)
    top = entry_name(folder.rsplit("/", 1)[-1]) if folder else entry_name(everything_name())
    strip = len(folder) + 1 if folder else 0
    # spool_dir is on disk: the default temporary folder may be memory (tmpfs), and a large zip must not sit in RAM
    out = tempfile.SpooledTemporaryFile(max_size=SPOOL_BYTES, dir=spool_dir)
    try:
        with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zf:
            entries = {d["path"]: entry_name(top, with_ending(d["path"][strip:])) for d in documents}
            folders = _occupied(list(entries.values())) | _occupied([entry_name(top, r[strip:]) + "/" for r in rows])
            names, total, unreadable = _Names(folders, set(entries.values())), 0, []
            for meta in documents:
                try:
                    doc = vfs.read(meta["path"], live_only=True)
                except OSError:
                    unreadable.append(meta["path"])
                    continue
                if doc is None:         # deleted while the zip was being built
                    continue
                total += _add_document(zf, names.file(entries[meta["path"]]), doc["content"],
                                       doc["updated_at"])
                if total > MAX_BYTES:
                    raise TooLarge(f"more than {MAX_BYTES // (1024 * 1024)} MB of text is more than one download "
                                   "can hold; download a smaller folder instead")
            occupied = _occupied([d["path"] for d in documents])
            for path in (r for r in rows if r not in occupied):
                name = names.folder(entry_name(top, path[strip:]))
                if name:
                    _add_folder(zf, name)
            if unreadable:      # said in the download itself, or it would pass for a whole one
                note = "Not in this download, because the stored text could not be read:\n\n" + "\n".join(unreadable) + "\n"
                _add_document(zf, names.file(entry_name(top, "NOT EXPORTED.txt")), note, time.time())
    except BaseException:
        out.close()
        raise
    out.seek(0)
    return out


def stream(held: Held):
    """The zip's bytes in chunks, closing it at the end. A client that goes away may leave this generator suspended, so
    the response also closes `held` in its background task; closing twice is harmless."""
    try:
        while chunk := held.file.read(CHUNK):
            yield chunk
    finally:
        held.close()
