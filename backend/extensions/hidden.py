"""Hidden folders: folders the owner keeps out of the page's tree.

They are for showing the writer to someone without showing everything in it.
A hidden folder is left out of /api/structure, which is what the page draws its
tree from and polls for changes. The documents themselves are untouched: a
direct link still opens one, and the assistant's tools ask for the whole
structure with ?all=1. The list is kept in <state dir>/hidden.json so it
survives a restart.
"""
from __future__ import annotations

from fastapi import APIRouter, HTTPException

from vfs import norm

from . import registry, statefile

router = APIRouter()
_STATE = "hidden"


def folders() -> list[str]:
    value = statefile.load(_STATE, {"folders": []})
    return [f for f in value.get("folders", []) if isinstance(f, str) and f]


def _under(path: str, hidden: list[str]) -> bool:
    return any(path == f or path.startswith(f + "/") for f in hidden)


def visible(structure: dict) -> dict:
    hidden = folders()
    if not hidden:
        return structure
    return {**structure,
            "folders": [f for f in structure.get("folders", []) if not _under(f, hidden)],
            "documents": [d for d in structure.get("documents", []) if not _under(d["path"], hidden)]}


@router.get("/api/hidden")
async def get_hidden():
    return {"folders": folders()}


@router.post("/api/hidden")
async def set_hidden(body: dict):
    """Replace the list of hidden folders. An empty list shows everything again."""
    wanted = body.get("folders")
    if not isinstance(wanted, list) or not all(isinstance(f, str) for f in wanted):
        raise HTTPException(400, "folders must be a list of folder paths")
    cleaned = sorted({norm(f) for f in wanted} - {""})
    statefile.save(_STATE, {"folders": cleaned})
    return {"folders": cleaned}


registry.route(router)
