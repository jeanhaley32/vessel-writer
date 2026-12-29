"""What the page asks about component kits (typst_kits.py).

GET  /api/typst/kits         {kits: [name]}
GET  /api/typst/kit?name=    {name, path, builtin, text, title, pieces, arrows, areas}; builtin: there is no document yet
POST /api/typst/kit {text}   {title, pieces, arrows, areas} of a kit's text before it is saved

The pieces, arrows and areas are what the kit's own call of kit() says, read by compiling it in the figures' sandbox, so
nothing else has to understand Typst. A text that is no kit is a 422 with Typst's message.
"""
from __future__ import annotations

import functools

from fastapi import APIRouter, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel

from . import registry
from . import typst_figures as tf
from . import typst_kits as kits
from .typst_figures import FigureError

router = APIRouter()


@functools.lru_cache(maxsize=32)
def _described(name: str, text: str) -> dict:
    tf.check_kit(name, text)
    files = {"main.typ": tf.PREFIX + f'#include "{kits.path_of(name)}"\n', "house.typ": tf.HOUSE,
             kits.path_of(name): kits.HEADER + text}
    found = tf.query_files(files, "query(<vessel-kit>).map(m => m.value)")
    data = found[0] if found else None
    # the label is the kit's to write too, so what it holds is not taken on trust
    if not (isinstance(data, dict) and isinstance(data.get("name"), str)
            and all(isinstance(data.get(key), list) and all(isinstance(e, dict) and isinstance(e.get("id"), str) for e in data[key])
                    for key in ("pieces", "arrows", "areas"))):
        raise FigureError(422, f'the kit "{name}" has no #kit(...) call')
    return {"title": data["name"], "pieces": data["pieces"], "arrows": data["arrows"], "areas": data["areas"]}


async def _describe(name: str, text: str) -> dict:
    try:
        return await run_in_threadpool(_described, name, text)
    except FigureError as exc:
        raise HTTPException(exc.status, exc.message)


@router.get("/api/typst/kits")
def kit_names():
    return {"kits": kits.names()}


@router.get("/api/typst/kit")
async def kit(name: str):
    text = kits.text(name)
    if text is None:
        raise HTTPException(404, "there is no kit of that name")
    own = kits.document(name) is not None
    return {"name": name, "path": kits.path_of(name), "builtin": not own, "text": text, **await _describe(name, text)}


class KitText(BaseModel):
    text: str


@router.post("/api/typst/kit")
async def check_kit(request: Request):
    body = await tf.read_body(request, KitText, '{"text": "..."}')
    return await _describe("draft", body.text)


registry.route(router)
