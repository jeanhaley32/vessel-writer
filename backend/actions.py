"""What an action is: a folder <WRITER_ACTIONS_DIR>/<group>/<name> with action.json, which says what it asks for, and run.sh.

An action runs only as it was approved. The approval holds a hash over both files and a copy of them; with one letter changed it
is another action, and waits again. tools/approve_action.py approves one, on the machine itself; the writer's page can only where
WRITER_ACTIONS_APPROVE_ON_PAGE says so, and then for a word the owner has typed. A script an assistant writes is a proposal until then.
"""
from __future__ import annotations

import difflib
import hashlib
import json
import os
import re
import time
import unicodedata
from pathlib import Path

import siteconfig

DIR = os.environ.get("WRITER_ACTIONS_DIR", "").strip()
ROOT = Path(os.path.expanduser(DIR)) if DIR else None
APPROVED = Path(os.path.expanduser(os.environ.get("WRITER_ACTIONS_APPROVED", "").strip() or str(siteconfig.STATE_DIR / "actions-approved.json")))
ID = re.compile(r"[a-z0-9][a-z0-9-]{0,39}/[a-z0-9][a-z0-9-]{0,39}")
SECRET = re.compile(r"[a-z0-9][a-z0-9-]{0,39}")      # its name, which is all the writer has of it
INPUT = re.compile(r"[a-z][a-z0-9 _-]{0,29}")
OWN_WORDS = ("id", "run", "needs")                                       # of a node's block, so no input may be called that
OWN_VARIABLES = {*"PATH HOME LANG LANGUAGE IFS ENV PWD OLDPWD SHELL SHELLOPTS PS1 PS2 PS4 CDPATH GLOBIGNORE EXECIGNORE TMPDIR TERM".split(),      # what a script leans on
                 *"RANDOM SRANDOM SECONDS EPOCHSECONDS EPOCHREALTIME LINENO SHLVL PPID UID EUID GROUPS OPTIND OPTARG OPTERR DIRSTACK FUNCNAME PIPESTATUS REPLY MAPFILE COPROC TMOUT POSIXLY_CORRECT".split()}      # bash's
OWN_BEGINNINGS = ("LD_", "LC_", "BASH", "COMP_", "HIST", "PYTHON", "PERL", "NODE_", "GCONV_", "MALLOC_", "GLIBC_")
WORD = 32      # of a hash's 64 letters, what an approval names: whoever writes the scripts could make two that share a short beginning
SCRIPT_CAP, SETTINGS_CAP, VALUE_CAP, INPUTS_MAX, TIMEOUT_MAX = 64_000, 16_000, 2_000, 20, 3600
BLANK = {*"\u2800\u115f\u1160\u3164\uffa0\u034f\u17b4\u17b5\U00016fe4\U0001d159"}      # signs, letters and marks by their kind, drawn as nothing
SELECTOR = re.compile("[\u180b-\u180d\u180f\ufe00-\ufe0f\U000e0100-\U000e01ef]")      # picks a form of the sign before it, such as an emoji's
TEXTS = {"title": 80, "about": 600, "good": 200, "bad": 200}


class Wrong(ValueError):
    """What is wrong with an action, in words for whoever wrote it."""


def _unseen(c: str, before: str) -> bool:
    """Whether a character shows as nothing, or as a space that is none to bash. `before` is the one it follows on its line."""
    if c in " \t":
        return False
    kind = unicodedata.category(c)
    if kind[0] in "CZ" or c in BLANK:
        return True
    if kind[0] != "M":
        return False
    return before in " \t" or (bool(SELECTOR.match(c)) and before.isascii())      # a mark needs a letter to sit on, a selector a sign to change


def _plain(text: str, where: str) -> str:
    """Refuses what the owner could not see when reading it."""
    for n, line in enumerate(text.split("\n"), 1):
        for before, c in zip(" " + line, line):
            if _unseen(c, before):
                raise Wrong(f"{where} has a character on line {n} that cannot be seen or is not the space it looks like (U+{ord(c):04X})")
    return text


def _texts(value):
    """Every text in what JSON gave, names included."""
    if isinstance(value, str):
        yield value
    elif isinstance(value, (list, dict)):
        for part in [*value, *value.values()] if isinstance(value, dict) else value:
            yield from _texts(part)


def variable(name: str) -> str:
    """What an input is called in the script: "wrong tries" is $WRONG_TRIES."""
    return re.sub(r"[ -]", "_", name).upper()


def _value(spec: dict, value) -> str:
    name = spec["name"]
    if not isinstance(value, str) or len(value) > VALUE_CAP or re.search(r"[\x00-\x1f\x7f]", value):
        raise Wrong(f"{name} must be one line of text, at most {VALUE_CAP} characters")
    if "choices" in spec and value not in spec["choices"]:
        raise Wrong(f"{name} must be one of: {', '.join(spec['choices'])}")
    if spec.get("kind") == "number" and not re.fullmatch(r"-?\d{1,15}(\.\d{1,9})?", value):
        raise Wrong(f"{name} must be a number")
    if spec.get("kind") == "secret" and value and not SECRET.fullmatch(value):
        raise Wrong(f"{name} must be the name of a secret, never the secret itself")
    if (spec.get("required") or spec.get("kind") == "secret") and not value:
        raise Wrong(f"{name} is needed")
    return value


def settings(text: str) -> dict:
    """action.json, checked. A key it does not know is an error, so that a misspelt one is noticed."""
    try:
        found = json.loads(text)
    except ValueError as exc:
        raise Wrong(f"action.json is not valid JSON: {exc}") from None
    if not isinstance(found, dict):
        raise Wrong("action.json must be an object")
    for said in _texts(found):      # written as \u...., it is plain in the file and hidden on the page
        _plain(said, "action.json")
    if unknown := set(found) - {*TEXTS, "inputs", "timeout_s"}:
        raise Wrong(f"action.json has {', '.join(sorted(unknown))}, which means nothing here")
    for key, cap in TEXTS.items():
        if not isinstance(found.setdefault(key, ""), str) or len(found[key]) > cap:
            raise Wrong(f"{key} must be text of at most {cap} characters")
    if not found["title"].strip():
        raise Wrong("title is needed")
    timeout = found.setdefault("timeout_s", 60)
    if type(timeout) is not int or not 1 <= timeout <= TIMEOUT_MAX:
        raise Wrong(f"timeout_s must be a whole number from 1 to {TIMEOUT_MAX}")
    inputs, names = found.setdefault("inputs", []), set()
    if not isinstance(inputs, list) or len(inputs) > INPUTS_MAX:
        raise Wrong(f"inputs must be a list of at most {INPUTS_MAX}")
    for spec in inputs:
        if not isinstance(spec, dict) or not isinstance(spec.get("name"), str) or not INPUT.fullmatch(spec["name"]):
            raise Wrong("each input needs a name of small letters, digits, spaces, - and _, beginning with a letter")
        name = spec["name"]
        if unknown := set(spec) - {"name", "about", "default", "choices", "kind", "required"}:
            raise Wrong(f"{name} has {', '.join(sorted(unknown))}, which means nothing here")
        if name in OWN_WORDS or variable(name) in OWN_VARIABLES or variable(name).startswith(OWN_BEGINNINGS):
            raise Wrong(f"an input cannot be called {name}")
        if variable(name) in names:
            raise Wrong(f"two inputs would both be ${variable(name)}")
        names.add(variable(name))
        if "choices" in spec and not (isinstance(spec["choices"], list) and spec["choices"] and all(isinstance(c, str) and c for c in spec["choices"])):
            raise Wrong(f"choices of {name} must be a list of texts")
        if spec.get("kind", "text") not in ("text", "number", "secret") or not isinstance(spec.get("required", False), bool) or not isinstance(spec.get("about", ""), str):
            raise Wrong(f"{name}: kind is text, number or secret, required is true or false, about is text")
        if spec.get("kind") == "secret":
            if spec.get("default") or "choices" in spec:
                raise Wrong(f"{name} is a secret: it has no default and no choices")
            spec["default"] = ""
            continue
        spec.setdefault("default", spec["choices"][0] if "choices" in spec else "")
        _value({**spec, "required": False, **({} if spec["default"] else {"kind": "text"})}, spec["default"])
    return found


def inputs(spec: dict, given: dict) -> dict[str, str]:
    """Each input as it was given, else its default, checked. Of a secret it is the name."""
    if unknown := set(given) - {i["name"] for i in spec["inputs"]}:
        raise Wrong(f"{', '.join(sorted(map(str, unknown)))}: this action does not ask for that")
    return {i["name"]: _value(i, given.get(i["name"], i["default"])) for i in spec["inputs"]}


def environment(spec: dict, values: dict) -> tuple[dict[str, str], dict[str, str]]:
    """What the script is run with, by variable: the inputs, and the names of the secrets the runner is to put in."""
    of = lambda secret: {variable(i["name"]): values[i["name"]] for i in spec["inputs"] if (i.get("kind") == "secret") == secret}
    return of(False), of(True)


def fingerprint(files: dict[str, str]) -> str:
    return hashlib.sha256(json.dumps([files["action.json"], files["run.sh"]]).encode()).hexdigest()


def read(ident: str) -> dict[str, str]:
    """Both files as they are now. Links are not followed out of the actions' folder."""
    if ROOT is None or not ID.fullmatch(ident):
        raise Wrong("there is no such action")
    root, files = ROOT.resolve(), {}
    for name, cap in (("action.json", SETTINGS_CAP), ("run.sh", SCRIPT_CAP)):
        path = (root / ident / name).resolve()
        if not path.is_relative_to(root) or not path.is_file():
            raise Wrong(f"there is no {ident}/{name}")
        if path.stat().st_size > cap:
            raise Wrong(f"{name} is larger than {cap} bytes")
        try:
            files[name] = _plain(path.read_bytes().decode("utf-8"), name)
        except (OSError, UnicodeDecodeError):
            raise Wrong(f"{name} cannot be read as text") from None
    return files


def approvals() -> dict:
    try:
        return json.loads(APPROVED.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}


def approve(ident: str, expected: str, where: str = "") -> str:
    """Approves an action as it is on disk, if that is still what `expected` (the first WORD letters of its hash) was said about.
    `where` is kept with the approval: "page" when it was given there."""
    files = read(ident)
    settings(files["action.json"])
    now = fingerprint(files)
    if len(expected) < WORD or not now.startswith(expected):
        raise Wrong(f"{ident} is now {now[:WORD]}, not {expected}: look at it again")
    kept = {**approvals(), ident: {"hash": now, "at": time.time(), "files": files, **({"where": where} if where else {})}}
    APPROVED.parent.mkdir(parents=True, exist_ok=True)
    temporary = APPROVED.with_suffix(".tmp")
    with open(os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as out:
        json.dump(kept, out, ensure_ascii=False)
    os.replace(temporary, APPROVED)
    return now


def look(ident: str, kept: dict | None = None) -> dict:
    """An action as it is now: {id, state, hash, ...}. The state is approved, changed (since it was approved), new or broken."""
    before = (approvals() if kept is None else kept).get(ident)
    try:
        files = read(ident)
        spec = settings(files["action.json"])
    except Wrong as exc:
        return {"id": ident, "state": "broken", "why": str(exc), "title": ident, "inputs": []}
    now = fingerprint(files)
    state = "approved" if before and before["hash"] == now else "changed" if before else "new"
    return {"id": ident, "state": state, "hash": now, **spec, **({"approved_at": before["at"]} if before else {}), "files": files, "odd": odd_signs(files),
            **({"before": before["files"], "diff": _changes(before["files"], files)} if state == "changed" else {})}


def odd_signs(files: dict) -> list[dict]:
    """Every sign outside plain ASCII, once per file and line: one that looks like a plain sign may be another, which makes a
    line do something else than it seems to. Nothing is refused for it; whoever approves is shown them."""
    found = []
    for name, text in files.items():
        for n, line in enumerate(text.split("\n"), 1):
            found += [{"file": name, "line": n, "sign": c, "code": f"U+{ord(c):04X}", "name": unicodedata.name(c, "").lower()}
                      for c in dict.fromkeys(line) if ord(c) > 126]
    return found


def _changes(before: dict, now: dict) -> list[str]:
    """What changed since the approval, a line each, beginning with "+", "-" or a space."""
    lines = []
    for name in ("run.sh", "action.json"):
        found = list(difflib.unified_diff(before[name].split("\n"), now[name].split("\n"), lineterm="", n=2))[2:]
        lines += [f"@ {name}", *(line for line in found if not line.startswith("@@"))] if found else []
    return lines


def everything() -> list[dict]:
    """Every action there is, in order, without its files."""
    if ROOT is None or not ROOT.is_dir():
        return []
    kept = approvals()
    idents = sorted(f"{d.parent.name}/{d.name}" for d in ROOT.glob("*/*") if d.is_dir() and ID.fullmatch(f"{d.parent.name}/{d.name}"))
    return [{k: v for k, v in look(i, kept).items() if k not in ("files", "before", "diff", "odd")} for i in idents]


def propose(ident: str, action_json: str, script: str) -> dict:
    """Writes an action down, new or over the one there is. It cannot run until it has been approved."""
    if ROOT is None or not ID.fullmatch(ident):
        raise Wrong("an action's id is group/name, of small letters, digits and -")
    settings(_plain(action_json, "action.json"))
    if not _plain(script, "the script").strip():
        raise Wrong("the script is empty")
    if len(script.encode()) > SCRIPT_CAP or len(action_json.encode()) > SETTINGS_CAP:
        raise Wrong(f"the script may be {SCRIPT_CAP} bytes and action.json {SETTINGS_CAP}")
    root, folder = ROOT.resolve(), ROOT / ident
    if not folder.resolve().is_relative_to(root):
        raise Wrong("that folder is a link to somewhere else")
    folder.mkdir(parents=True, exist_ok=True)
    for name, text in (("action.json", action_json), ("run.sh", script)):
        temporary = folder / f".{name}.tmp"
        temporary.write_bytes(text.encode("utf-8"))
        os.replace(temporary, folder / name)
    return look(ident)
