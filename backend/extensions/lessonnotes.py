"""The player's notes: small markdown documents in one folder (LESSON_NOTES_DIR), made and edited from the lesson page.

The folder is plain files, so the teacher reads them straight from disk and the player's practice shell can see them too.
A note is only sent to the teacher when the player presses Share; the teacher is then handed that note's text once, as data.
A name may carry folders ("class/week 1/Note"): each part is a plain bounded name, the tree is at most DEPTH folders deep, and every path is
checked to stay inside the folder (the practice shell can plant a symlink there, so the resolved path is checked, not the text).
A note's name always ends in .md.
"""
from __future__ import annotations

import json
import os
import pathlib
import re
import time

NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9 _.()-]{0,58}")
DOC_CAP = 100_000
MAX_DOCS = 200
MAX_DIRS = 100
DEPTH = 4
SHARE_CAP = 6000
BAD = "a note's name is letters, digits, spaces and - _ . ( ), up to 60 characters a part, with / between folders (at most %d deep)" % DEPTH


def root() -> pathlib.Path | None:
    raw = os.environ.get("LESSON_NOTES_DIR", "").strip()
    return pathlib.Path(os.path.expanduser(raw)) if raw else None


def enabled() -> bool:
    return root() is not None


def _parts(name, last_md: bool) -> list[str]:
    if not isinstance(name, str):
        raise ValueError("a note needs a name")
    parts = [x.strip() for x in name.strip().strip("/").split("/")]
    if last_md and parts[-1].lower().endswith(".md"):
        parts[-1] = parts[-1][:-3].strip()
    if not parts or len(parts) > DEPTH + (1 if last_md else 0):
        raise ValueError(BAD)
    for x in parts:
        if not NAME.fullmatch(x) or x.endswith(".") or ".." in x:
            raise ValueError(BAD)
    return parts


def clean(name) -> str:
    """A note's path under the folder: the parts given, the last one ending in .md. Raises ValueError when it is not a plain name."""
    parts = _parts(name, True)
    return "/".join(parts[:-1] + [parts[-1] + ".md"])


def clean_dir(name) -> str:
    return "/".join(_parts(name, False))


def _inside(rel: str) -> pathlib.Path:
    """The real path of rel, refusing anything that resolves outside the notes folder (a symlink made from the practice shell)."""
    r = root().resolve()
    p = (r / rel).resolve()
    if p != r and r not in p.parents:
        raise ValueError("that name leads outside the notes folder")
    return p


def _shared_file() -> pathlib.Path:
    return root() / ".shared.json"


def _shared() -> dict:
    try:
        return json.loads(_shared_file().read_text())
    except (OSError, ValueError):
        return {}


def _visible(r: pathlib.Path, p: pathlib.Path) -> bool:
    rel = p.relative_to(r).parts
    return len(rel) <= DEPTH + 1 and not any(x.startswith(".") for x in rel) and not p.is_symlink()


def listing() -> list[dict]:
    r = root()
    r.mkdir(parents=True, exist_ok=True)
    shared = _shared()
    out = []
    for p in sorted((q for q in r.rglob("*.md") if q.is_file() and _visible(r, q)), key=lambda q: q.stat().st_mtime, reverse=True)[:MAX_DOCS]:
        st = p.stat()
        rel = p.relative_to(r).as_posix()
        out.append({"name": rel, "mtime": int(st.st_mtime), "size": st.st_size, "shared": shared.get(rel, 0) >= int(st.st_mtime)})
    return out


def dirs() -> list[str]:
    r = root()
    r.mkdir(parents=True, exist_ok=True)
    return sorted(q.relative_to(r).as_posix() for q in r.rglob("*") if q.is_dir() and _visible(r, q) and len(q.relative_to(r).parts) <= DEPTH)[:MAX_DIRS]


def read(name: str) -> str:
    p = _inside(clean(name))
    if not p.is_file():
        raise FileNotFoundError(name)
    return p.read_text(errors="replace")


def write(name: str, text) -> dict:
    if not isinstance(text, str):
        raise ValueError("text must be a string")
    if len(text.encode()) > DOC_CAP:
        raise ValueError(f"a note is at most {DOC_CAP // 1000} KB")
    r = root()
    r.mkdir(parents=True, exist_ok=True)
    rel = clean(name)
    p = _inside(rel)
    if not p.exists() and len(listing()) >= MAX_DOCS:
        raise ValueError("too many notes; delete one first")
    p.parent.mkdir(parents=True, exist_ok=True)
    _inside(rel)                                           # the folders just made are real folders inside the notes folder
    tmp = p.parent / (".tmp-" + p.name)
    tmp.write_text(text)
    tmp.replace(p)
    return {"name": rel, "mtime": int(p.stat().st_mtime)}


def delete(name: str) -> None:
    p = _inside(clean(name))
    if p.is_file():
        p.unlink()


def rename(old: str, new: str) -> str:
    a, b = _inside(clean(old)), _inside(clean(new))
    if not a.is_file():
        raise FileNotFoundError(old)
    if b.exists():
        raise ValueError("a note with that name already exists")
    b.parent.mkdir(parents=True, exist_ok=True)
    _inside(clean(new))
    a.rename(b)
    shared = _shared()
    if clean(old) in shared:
        shared[clean(new)] = shared.pop(clean(old))
        _shared_file().write_text(json.dumps(shared))
    return clean(new)


def make_dir(name: str) -> str:
    rel = clean_dir(name)
    if len(dirs()) >= MAX_DIRS and not _inside(rel).exists():
        raise ValueError("too many folders; delete one first")
    p = _inside(rel)
    p.mkdir(parents=True, exist_ok=True)
    _inside(rel)
    return rel


def remove_dir(name: str) -> None:
    """Only an empty folder goes; a folder with notes in it has to be emptied first, so a stray click never deletes work."""
    p = _inside(clean_dir(name))
    if not p.is_dir():
        return
    if any(not x.name.startswith(".tmp-") for x in p.iterdir()):
        raise ValueError("that folder is not empty; move or delete what is in it first")
    p.rmdir()


def mark_shared(name: str) -> str:
    """Record that this note, as it is now, went to the teacher; returns its text (capped)."""
    fname = clean(name)
    text = read(fname)
    shared = _shared()
    shared[fname] = int(time.time()) + 1
    _shared_file().write_text(json.dumps(shared))
    return text[:SHARE_CAP]
