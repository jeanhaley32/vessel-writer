"""Action nodes: a block in a document that runs a script the owner approved (docs/actions.md).

The document holds only which action and with what inputs. What an action is, and when it may run, is backend/actions.py. This has
the routes, starts the runs and keeps what came of them, by document and node, in <state dir>/action-runs.json. The script is run by
the command in WRITER_ACTIONS_RUNNER, which is handed the text that was approved, not a path, so that what runs is what was checked.

Only the owner starts or stops one. On a writer without a login that is whoever can reach it without an assistant's key, which is
why nothing but an approved script can be started here, and why one can be approved here only where the owner has turned that on.
"""
from __future__ import annotations

import asyncio
import codecs
import json
import logging
import os
import shlex
import time
import uuid

from fastapi import APIRouter, HTTPException, Request

import actions
import personas
import school
import siteconfig

from . import comments, registry, statefile

log = logging.getLogger("vessel-writer.actions")
router = APIRouter()
RUNNER = shlex.split(os.environ.get("WRITER_ACTIONS_RUNNER", ""))
HOW_TO_APPROVE = os.environ.get("WRITER_ACTIONS_APPROVE_HINT", "").strip() or "On the writer's machine: tools/approve_action.py {id} {hash}"
ON_PAGE = os.environ.get("WRITER_ACTIONS_APPROVE_ON_PAGE", "").strip() == "1"
if ON_PAGE:
    HOW_TO_APPROVE = "The owner reads the script in its node and types a word there"
SECRETS = bool(os.environ.get("WRITER_SECRETS_KEEPER", "").strip())
OFFERED = bool(actions.ROOT and RUNNER) and not (siteconfig.GUEST or school.enabled())
TEMPLATES = siteconfig.REPO / "templates" / "action"
_STATE = "action-runs"
KEPT, NODES_MAX, AT_ONCE, OUTPUT_CAP, STORED_CAP, NODE_CAP = 10, 500, 3, 200_000, 20_000, 60
TELL_EVERY_S, GRACE_S = 0.25, 20

_runs: dict[str, list[dict]] = {}      # "document\nnode" → its runs, the newest first
_find_document = None      # set by the app: path → the own path of a document that is there, or None
_going: dict[str, dict] = {}           # a run's id → {run, key, process, stopped}


def bind_documents(lookup) -> None:
    global _find_document
    _find_document = lookup


def _key(path: str, node: str) -> str:
    return f"{path}\n{node}"


def _load() -> None:
    _runs.update(statefile.load(_STATE, {}))
    for run in (r for runs in _runs.values() for r in runs):
        if run["state"] == "running":      # the writer was stopped under it, and the script with it
            run.update(state="failed", why="The writer was restarted while it ran.")


def _save() -> None:
    while len(_runs) > NODES_MAX:
        del _runs[min(_runs, key=lambda key: _runs[key][0]["at"])]
    statefile.save(_STATE, {key: [{**run, "output": run["output"][-STORED_CAP:]} for run in runs] for key, runs in _runs.items()})


def _shown(run: dict) -> dict:
    """Without its output, which the pages are told as it comes; its length says whether one missed some."""
    return {**{k: v for k, v in run.items() if k != "output"}, "length": len(run["output"])}


def _owner_only(request: Request) -> None:
    if getattr(request.state, "role", None) != "owner":
        raise HTTPException(403, "only the owner can approve an action, run one, or stop one")


def _document(path: str) -> str:
    """Its own path, whichever way it was written: the runs are kept by it."""
    found = _find_document(path)
    if found is None:
        raise HTTPException(404, "there is no such document")
    return found


def _text(body: dict, name: str, cap: int) -> str:
    value = body.get(name)
    if not isinstance(value, str) or not value.strip() or len(value) > cap or "\n" in value:
        raise HTTPException(400, f"{name} is needed, one line of at most {cap} characters")
    return value


@router.get("/api/actions")
async def listed():
    """Every action there is and whether it may run, without the scripts; and how one is approved."""
    return {"actions": await asyncio.to_thread(actions.everything), "approve": HOW_TO_APPROVE, "on_page": ON_PAGE, "secrets": SECRETS}


@router.get("/api/actions/one")
async def one(id: str):
    """One action with its files, and where it changed since it was approved, the files as they were then."""
    found = await asyncio.to_thread(actions.look, id)
    if found["state"] == "broken" and found["why"] == "there is no such action":
        raise HTTPException(404, found["why"])
    return found


@router.get("/api/actions/template")
async def template():
    """For an assistant that is to write one: the guide, and a blank action, script and document to start from."""
    read = lambda path: path.read_text(encoding="utf-8")
    return {"guide": read(siteconfig.REPO / "docs" / "actions.md"), "action_json": read(TEMPLATES / "action.json"),
            "script": read(TEMPLATES / "run.sh"), "document": read(TEMPLATES / "document.md")}


@router.post("/api/actions/propose")
async def propose(body: dict):
    """{id, action_json, script}: writes an action down. It waits for the owner's approval, as every change to one does."""
    if not all(isinstance(body.get(name), str) for name in ("id", "action_json", "script")):
        raise HTTPException(400, "id, action_json and script are needed, each a text")
    try:
        found = await asyncio.to_thread(actions.propose, body["id"], body["action_json"], body["script"])
    except actions.Wrong as exc:
        raise HTTPException(400, str(exc)) from None
    log.info("action %s was written by %s", body["id"], (personas.current.get() or {}).get("name", "the owner or the first assistant"))
    comments._publish({"type": "actions_changed"})
    return {"id": found["id"], "state": found["state"], "hash": found["hash"], "approve": HOW_TO_APPROVE.replace("{id}", found["id"]).replace("{hash}", found["hash"][:actions.WORD])}


async def approve(body: dict, request: Request):
    """{id, hash, said}: `hash` is that of the script the page showed, whole, and `said` the word typed under it."""
    _owner_only(request)
    ident, expected, said = _text(body, "id", 81), _text(body, "hash", 64), _text(body, "said", 200)
    if len(expected) != 64:
        raise HTTPException(400, "hash must be the whole of it")
    if said.strip().lower() != "approve":
        raise HTTPException(400, "to approve it, type: approve")
    try:
        await asyncio.to_thread(actions.approve, ident, expected, "page")
    except actions.Wrong:
        raise HTTPException(409, "it is not what this page showed any more: read it again") from None
    log.warning("action %s %s was approved on the page", ident, expected[:actions.WORD])
    comments._publish({"type": "actions_changed"})
    return {"ok": True}


if ON_PAGE:
    router.post("/api/actions/approve")(approve)


@router.get("/api/actions/runs")
async def runs(doc: str):
    """{node: [run, ...]}: the runs of a document's nodes, the newest first, and that one alone with its output."""
    before = _key(doc, "")
    return {"runs": {key[len(before):]: [found[0], *map(_shown, found[1:])] for key, found in _runs.items() if key.startswith(before)}}


def _check_needs(doc: str, needs) -> None:
    if not isinstance(needs, list) or len(needs) > NODES_MAX or not all(isinstance(n, dict) and isinstance(n.get("node"), str) for n in needs):
        raise HTTPException(400, "needs must be a list of {node, run}")
    for need in needs:
        run = next(iter(_runs.get(_key(doc, need["node"]), [])), None)
        holds = run is not None and run["id"] == need.get("run") and run["state"] == "passed"
        if not holds or (now := actions.look(run["action"]))["state"] != "approved" or now["hash"] != run["hash"]:
            raise HTTPException(409, f"{need['node']} has to pass first")


@router.post("/api/actions/run")
async def start(body: dict, request: Request):
    """{doc, node, action, hash, inputs, needs}. `hash` is that of the action the page shows, so that what is pressed is what runs.
    `needs` is [{node, run}], the runs the page found to hold for the nodes this one waits for: they must still be the newest, and passed."""
    _owner_only(request)
    doc, node, ident = _text(body, "doc", 1000), _text(body, "node", NODE_CAP), _text(body, "action", 81)
    given = body.get("inputs")
    if not isinstance(given, dict):
        raise HTTPException(400, "inputs must be an object")
    doc = _document(doc)
    action = await asyncio.to_thread(actions.look, ident)
    if action["state"] != "approved":
        raise HTTPException(409, action.get("why") or f"{action['title']} has not been approved as it is now")
    if body.get("hash") != action["hash"]:
        raise HTTPException(409, "the action changed since this page was loaded")
    try:
        values = actions.inputs(action, given)
    except actions.Wrong as exc:
        raise HTTPException(400, str(exc)) from None
    await asyncio.to_thread(_check_needs, doc, body.get("needs", []))
    env, wanted = actions.environment(action, values)
    if wanted and not SECRETS:
        raise HTTPException(409, "this writer has nowhere to keep secrets")
    key = _key(doc, node)
    if any(going["key"] == key for going in _going.values()):
        raise HTTPException(409, "it is running already")
    if len(_going) >= AT_ONCE:
        raise HTTPException(429, f"{AT_ONCE} actions are running: wait for one of them")
    run = {"id": uuid.uuid4().hex[:12], "doc": doc, "node": node, "action": ident, "hash": action["hash"], "inputs": values,
           "at": time.time(), "state": "running", "output": ""}
    going = _going[run["id"]] = {"run": run, "key": key, "process": None, "stopped": False, "loop": asyncio.get_running_loop()}
    _runs[key] = [run, *({**old, "output": old["output"][-STORED_CAP:]} for old in _runs.get(key, []))][:KEPT]
    _save()
    comments._publish({"type": "action_run", "run": _shown(run)})
    job = {"script": action["files"]["run.sh"], "env": env, "timeout_s": action["timeout_s"], **({"secrets": wanted, "action": ident} if wanted else {})}
    going["task"] = asyncio.create_task(_follow(going, job))
    return {"run": run}


async def _follow(going: dict, job: dict) -> None:
    run, status = going["run"], None
    try:
        going["process"] = process = await asyncio.create_subprocess_exec(*RUNNER, stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
                                                                          stderr=asyncio.subprocess.STDOUT)
        process.stdin.write(json.dumps(job).encode() + b"\n")
        if going["stopped"]:
            process.stdin.close()
        reader = asyncio.create_task(_read(process, run))
        try:
            await asyncio.wait_for(asyncio.shield(reader), job["timeout_s"] + GRACE_S)
        except asyncio.TimeoutError:      # the runner has a limit of its own; this is for one that hangs
            process.kill()
            await reader
        status = await process.wait()
    except OSError as exc:
        run["why"] = f"The runner could not be started: {exc.strerror}."
    except Exception:
        log.exception("action run %s", run["id"])
        run["why"] = "The writer lost the run. Its log says why."
    finally:
        if (process := going["process"]) and process.returncode is None:
            process.kill()
        del _going[run["id"]]
        run.update(state="passed" if status == 0 and not going["stopped"] else "failed", took=round(time.time() - run["at"], 1), status=status)
        if going["stopped"]:
            run["why"] = "You stopped it."
        elif status == 124 and run["took"] >= job["timeout_s"]:
            run["why"] = f"It took longer than {job['timeout_s']} seconds."
        _save()
        comments._publish({"type": "action_run", "run": _shown(run)})


async def _read(process, run: dict) -> None:
    """What it prints, told to the pages a few times a second at most."""
    decode, told = codecs.getincrementaldecoder("utf-8")("replace").decode, len(run["output"])
    due, cut = None, False

    def tell():
        nonlocal told, due
        due = None
        if len(run["output"]) > told:
            comments._publish({"type": "action_output", "id": run["id"], "doc": run["doc"], "node": run["node"], "from": told, "text": run["output"][told:]})
            told = len(run["output"])

    while True:
        piece = await process.stdout.read(8192)
        said, room = decode(piece, final=not piece).replace("\r\n", "\n").replace("\x00", "\ufffd"), OUTPUT_CAP - len(run["output"])
        if said and not cut:
            cut = len(said) > room
            run["output"] += said[:room] + "\n(More was printed than is kept.)\n" if cut else said
        if not piece:
            break
        due = due or asyncio.get_running_loop().call_later(TELL_EVERY_S, tell)
    if due:
        due.cancel()
    tell()


@router.post("/api/actions/stop")
async def stop(body: dict, request: Request):
    """{id}: a run's. The runner kills the script when its standard input closes."""
    _owner_only(request)
    going = _going.get(body.get("id"))
    if going is None:
        raise HTTPException(404, "it is not running")
    _end(going)
    return {"ok": True}


def _end(going: dict) -> None:
    going["stopped"] = True
    process = going["process"]
    if process is not None:
        process.stdin.close()
        going["loop"].call_later(5, lambda: process.returncode is None and process.kill())


def _on_move(vfs, old: str, new: str) -> None:
    for key in [k for k in _runs if k.startswith(_key(old, ""))]:
        moved = _runs.pop(key)
        for run in moved:
            run["doc"] = new
        _runs[_key(new, key.split("\n", 1)[1])] = moved
    for going in _going.values():
        going["key"] = _key(going["run"]["doc"], going["run"]["node"])
    _save()


def _on_purge(vfs, path: str) -> None:
    for going in [g for g in _going.values() if g["key"].startswith(_key(path, ""))]:
        going["key"] = ""      # a new document of that name has nothing to do with it
        going["loop"].call_soon_threadsafe(_end, going)
    if gone := [k for k in _runs if k.startswith(_key(path, ""))]:
        for key in gone:
            del _runs[key]
        _save()


if OFFERED:
    _load()
    registry.route(router)
    registry.on("on_move", _on_move)
    registry.on("on_purge", _on_purge)
