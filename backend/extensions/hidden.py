"""Hidden folders: folders the owner keeps out of the page's tree.

They are for showing the writer to someone without showing everything in it.
A hidden folder is left out of /api/structure, which is what the page draws its
tree from and polls for changes. The documents themselves are untouched: a
direct link still opens one, and the assistant's tools ask for the whole
structure with ?all=1. Tickets can be kept out the same way: one that carries a
hidden ticket label is in no list the page asks for, and a label can be left
off the tickets that stay. The bd command shows everything. The list is kept in <state dir>/hidden.json so it
survives a restart.
"""
from __future__ import annotations

from fastapi import APIRouter, HTTPException

from vfs import followed, norm

from . import registry, statefile

router = APIRouter()
_STATE = "hidden"


def folders() -> list[str]:
    value = statefile.load(_STATE, {"folders": []})
    return [f for f in value.get("folders", []) if isinstance(f, str) and f]


def _strings(key: str) -> list[str]:
    return [v for v in statefile.load(_STATE, {}).get(key, []) if isinstance(v, str) and v]


def shown_tickets(issues: list[dict]) -> list[dict]:
    """The tickets the page may list, without the labels it may not name."""
    out, unnamed = set(_strings("ticket_labels")), set(_strings("unnamed_labels"))
    if not out and not unnamed:
        return issues
    return [{**i, "labels": [l for l in i.get("labels") or [] if l not in unnamed]} for i in issues if not out & set(i.get("labels") or [])]


def _under(path: str, hidden: list[str]) -> bool:
    return any(path == f or path.startswith(f + "/") for f in hidden)


def visible(structure: dict) -> dict:
    hidden = folders()
    if not hidden:
        return structure
    return {**structure,
            "folders": [f for f in structure.get("folders", []) if not _under(f, hidden)],
            "documents": [d for d in structure.get("documents", []) if not _under(d["path"], hidden)],
            "shortcuts": [s for s in structure.get("shortcuts", []) if not _under(s["path"], hidden) and not _under(s["folder"], hidden)]}


@router.get("/api/hidden")
async def get_hidden():
    return {"folders": folders(), "ticket_labels": _strings("ticket_labels"), "unnamed_labels": _strings("unnamed_labels")}


@router.post("/api/hidden")
async def set_hidden(body: dict):
    """Replace the list of hidden folders, and the ticket lists when they are given. An empty list shows everything again."""
    wanted = body.get("folders", folders())
    if not isinstance(wanted, list) or not all(isinstance(f, str) for f in wanted):
        raise HTTPException(400, "folders must be a list of folder paths")
    cleaned = sorted({norm(f) for f in wanted} - {""})
    kept = {key: _strings(key) for key in ("ticket_labels", "unnamed_labels")}
    for key in kept:
        given = body.get(key, kept[key])
        if not isinstance(given, list) or not all(isinstance(v, str) for v in given):
            raise HTTPException(400, f"{key} must be a list of labels")
        kept[key] = sorted(set(given) - {""})
    statefile.save(_STATE, {"folders": cleaned, **kept})
    return {"folders": cleaned, **kept}


def _on_rename(old: str, new: str, **_) -> None:
    """A folder stays hidden when it, or one above it, is renamed or moved."""
    old, new = norm(old), norm(new)
    now = [new + f[len(old):] if _under(f, [old]) else f for f in folders()]
    if now != folders():
        statefile.save(_STATE, {**statefile.load(_STATE, {}), "folders": sorted(set(now))})


def _on_repath(renamed_folders: dict, **_) -> None:
    """A hidden folder stays hidden under its new name."""
    now = sorted({norm(followed(f, renamed_folders)) for f in folders()} - {""})
    if now != folders():
        statefile.save(_STATE, {**statefile.load(_STATE, {}), "folders": now})


registry.on("on_rename", _on_rename)
registry.on("on_repath", _on_repath)
registry.route(router)
