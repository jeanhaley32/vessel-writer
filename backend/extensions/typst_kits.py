"""Which component kits there are, and what the sandbox is given of those a figure names.

A kit is the document kits/<name>.typ, or one that ships here (typst/kits) while there is no document of that name.
A figure never reaches the document store: the text of each kit it names is written into the compile's root, beside
a kits.typ that hands them to flow() (typst/house.typ). Who may read a kit is who may read the document: a deleted one
is gone, a hidden one can be named but is in no list, and a name is only ever a name, never a path.
"""
from __future__ import annotations

import json
import re
from pathlib import Path

FOLDER = "kits"
BUILTIN = {path.stem: path.read_text() for path in sorted((Path(__file__).resolve().parent / "typst" / "kits").glob("*.typ"))}
NAME = re.compile(r"[^\W_][\w \-]{0,59}")                     # no dot and no slash: nothing that could leave the folder
NAMES_A_KIT = re.compile(r'\bkit\s*:\s*(?:"([^"\\\n]*)")?')     # also in a comment, which only offers a kit nobody asks for
MOST = 4                                                       # kits one figure may name
HEADER = '#import "../house.typ": *\n'                         # one line, as a figure's: a kit's errors count from its own text

_read = lambda path: None       # a live document's text, or None
_paths = lambda: []             # the documents that are listed (hidden folders left out)


def bind_documents(read, paths) -> None:
    global _read, _paths
    _read, _paths = read, paths


def valid(name: str) -> bool:
    return bool(NAME.fullmatch(name))


def path_of(name: str) -> str:
    return f"{FOLDER}/{name}.typ"


def names() -> list[str]:
    """Every kit there is to see, in the order they are offered."""
    found = {path[len(FOLDER) + 1:-4] for path in _paths() if path.startswith(FOLDER + "/") and path.endswith(".typ")}
    return sorted({*BUILTIN, *filter(valid, found)}, key=str.casefold)


def document(name: str) -> str | None:
    return _read(path_of(name)) if valid(name) else None


def text(name: str) -> str | None:
    own = document(name)
    return BUILTIN.get(name) if own is None else own


def named_in(source: str) -> list[str] | None:
    """The kits a source names in plain text, or None when it says nothing of kits."""
    found = [m.group(1) for m in NAMES_A_KIT.finditer(source)]
    return list(dict.fromkeys(name for name in found if name is not None)) if found else None


def _string(value: str) -> str:
    return json.dumps(value, ensure_ascii=False)      # a valid name needs no escape Typst reads differently


def sandbox_files(texts: dict[str, str]) -> dict[str, str]:
    """The files for a compile: each kit, and kits.typ, whose flow() has them at hand."""
    offered = "".join(f"  {_string(name)}: include {_string(path_of(name))},\n" for name in texts)
    known = "".join(f"{_string(name)}, " for name in names())
    wrapper = ('#import "house.typ" as house\n'
               f"#let flow = house.flow.with(known: ({known}), kits: ({offered or ':'}))\n")
    return {"kits.typ": wrapper, **{path_of(name): HEADER + body for name, body in texts.items()}}
