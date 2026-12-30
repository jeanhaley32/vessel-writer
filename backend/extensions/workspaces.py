"""Workspaces: named sets of folders, documents and links, so the page can show one piece of work at a time.

A workspace only points at things. Nothing is moved or copied, a document can be in several, and the page can always
show everything. The list is kept in <state dir>/workspaces.json, so every device sees the same workspaces and each
one opens on the document that was last open in it. One may name a folder on this machine, its `root`: the code that belongs to
it, which the Code view (static/next/code-tour.js) opens in VS Code. Each has a ticket label: the tickets that carry it are its tickets. Which workspace a device is looking at is that device's business.
"""
from __future__ import annotations

import os
import re
import secrets
import threading

from fastapi import APIRouter, HTTPException

import siteconfig
from vfs import followed, norm

from . import registry, statefile

router = APIRouter()
_STATE = "workspaces"
_lock = threading.Lock()
NAME_MAX, ITEMS_MAX, WORKSPACES_MAX = 60, 500, 100


def _load() -> list[dict]:
    found = statefile.load(_STATE, {"workspaces": []}).get("workspaces", [])
    for w in found:
        w.setdefault("label", _label_for(w["name"]))
    return found


def _label_for(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    return f"ws:{slug or secrets.token_hex(3)}"[:40]


def _label(value) -> str:
    if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.:/-]{0,39}", value):
        raise HTTPException(400, "a ticket label is letters, digits and _ . : / -, up to 40")
    return value


def _save(found: list[dict]) -> None:
    statefile.save(_STATE, {"workspaces": found})


def _name(value) -> str:
    if not isinstance(value, str) or not value.strip():
        raise HTTPException(400, "a workspace needs a name")
    return " ".join(value.split())[:NAME_MAX]


def _item(value) -> dict:
    kind = value.get("kind") if isinstance(value, dict) else None
    if kind in ("folder", "doc") and isinstance(value.get("path"), str) and norm(value["path"]):
        return {"kind": kind, "path": norm(value["path"])}
    if kind == "link":
        url, label = value.get("url"), value.get("label")
        # only a web address or a path on this host: a workspace is drawn as links, and a javascript: one would run
        if isinstance(url, str) and url.startswith(("http://", "https://", "/")) and len(url) <= 2000:
            return {"kind": "link", "url": url, "label": (label if isinstance(label, str) and label.strip() else url)[:NAME_MAX]}
    raise HTTPException(400, "an item is a folder or doc with a path, or a link with a url")


def _root(value) -> str | None:
    """A folder of code, or None for none, as VS Code has it. It is only checked to be there, and not even that where VS
    Code runs elsewhere; the writer never reads what is in it."""
    if value is None or value == "":
        return None
    if not siteconfig.VSCODE_URL:      # so never on a guest instance, where asking would tell what folders there are
        raise HTTPException(400, "this writer has no VS Code to open a folder in")
    if not isinstance(value, str) or len(value) > 1000 or "\x00" in value:
        raise HTTPException(400, "root is the path of a folder, or null")
    if siteconfig.VSCODE_ELSEWHERE:
        if not value.strip().startswith("/"):
            raise HTTPException(400, "give the whole path, as it is where VS Code runs, like /workspace")
        return value.strip()
    folder = os.path.normpath(os.path.expanduser(value.strip()))
    if not os.path.isabs(folder):
        raise HTTPException(400, "give the whole path, like /home/you/project or ~/project")
    if not os.path.isdir(folder):
        raise HTTPException(400, f"there is no folder {folder} on the writer's machine")
    return folder


def _find(found: list[dict], wid: str) -> dict:
    for w in found:
        if w["id"] == wid:
            return w
    raise HTTPException(404, "no such workspace")


@router.get("/api/workspaces")
def list_workspaces():
    return {"workspaces": _load()}


@router.post("/api/workspaces")
def create(body: dict):
    name = _name(body.get("name"))
    label = _label(body["label"]) if body.get("label") else _label_for(name)
    made = {"id": secrets.token_hex(4), "name": name, "label": label, "items": [_item(i) for i in body.get("items") or []][:ITEMS_MAX], "open": None}
    with _lock:
        found = _load()
        if len(found) >= WORKSPACES_MAX:
            raise HTTPException(409, "there are too many workspaces")
        _save(found + [made])
    return made


@router.post("/api/workspaces/{wid}")
def change(wid: str, body: dict):
    """Any of: name, label (of its tickets), add (an item, with at: its place), remove (an item), open (the document it was last on), root (its
    folder of code, or null)."""
    root = _root(body["root"]) if "root" in body else None
    with _lock:
        found = _load()
        w = _find(found, wid)
        if "name" in body:
            w["name"] = _name(body["name"])
        if "label" in body:
            w["label"] = _label(body["label"])
        if "remove" in body:
            gone = _item(body["remove"])
            key = "url" if gone["kind"] == "link" else "path"
            w["items"] = [i for i in w["items"] if (i["kind"], i.get(key)) != (gone["kind"], gone[key])]
        if "add" in body:
            new = _item(body["add"])
            if new not in w["items"]:
                if len(w["items"]) >= ITEMS_MAX:
                    raise HTTPException(409, "this workspace is full")
                at = body.get("at")
                w["items"].insert(at if type(at) is int and at >= 0 else len(w["items"]), new)
        if "root" in body:
            w["root"] = root
        if "open" in body:
            w["open"] = norm(body["open"]) if isinstance(body["open"], str) else None
        _save(found)
    return w


@router.delete("/api/workspaces/{wid}")
def delete(wid: str):
    """The set goes; what was in it stays where it is."""
    with _lock:
        found = _load()
        found.remove(_find(found, wid))
        _save(found)
    return {"deleted": wid}


def _moved(old: str, new: str, **_):
    """A renamed or moved folder or document keeps its place in every workspace."""
    old, new = norm(old), norm(new)
    follow = lambda p: new + p[len(old):] if p and (p == old or p.startswith(old + "/")) else p
    with _lock:
        found = _load()
        before = repr(found)
        for w in found:
            w["open"] = follow(w.get("open"))
            for i in w["items"]:
                if "path" in i:
                    i["path"] = follow(i["path"])
        if repr(found) != before:
            _save(found)


def _folder_deleted(path: str, lost: list, **_):
    """A deleted folder, and any under it, leaves every workspace. `lost` is told what went and where it was, in the order that
    puts it back. A document's item stays: the page skips one that is gone, and undeleting the document brings it back."""
    path = norm(path)
    with _lock:
        found = _load()
        for w in found:
            gone = [(at, i) for at, i in enumerate(w["items"])
                    if i["kind"] == "folder" and (i["path"] == path or i["path"].startswith(path + "/"))]
            lost += [{"id": w["id"], "add": i, "at": at} for at, i in gone]
            w["items"] = [i for i in w["items"] if i not in [g for _, g in gone]]
        if lost:
            _save(found)


def _on_repath(documents: dict, renamed_folders: dict, **_):
    with _lock:
        found = _load()
        before = repr(found)
        for w in found:
            w["open"] = documents.get(w.get("open"), w.get("open"))
            for i in w["items"]:
                if i["kind"] == "folder":
                    i["path"] = followed(i["path"], renamed_folders)
                elif i["kind"] == "doc":
                    i["path"] = documents.get(i["path"], i["path"])
        if repr(found) != before:
            _save(found)


registry.on("on_rename", _moved)
registry.on("on_repath", _on_repath)
registry.on("on_rmdir", _folder_deleted)
registry.route(router)
