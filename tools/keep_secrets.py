#!/usr/bin/env python3
"""Keeps the secrets that actions are given, on the machine that runs them: a keeper, as WRITER_SECRETS_KEEPER names one (docs/actions.md).

It reads one line of JSON and answers with one. Any program that does the same can take its place:

    {"do": "keep", "name", "value", "for": action, "replace": bool}      {"ok": true}
    {"do": "allow", "name", "for": action}                               {"ok": true}
    {"do": "forget", "name"}                                             {"ok": true}
    {"do": "names"}                                                      {"secrets": [{"name", "at", "for": [action, ...]}]}
    {"do": "give", "names": [name, ...], "for": action}                  {"values": {name: value}}      (the runner asks, the writer never does)

What goes wrong is {"wrong": "in words"}, and never holds a value. This one has each value encrypted by systemd-creds for this user on
this machine, bound to its TPM where it has one, in ~/.local/share/writer-secrets: a copy of the files is of no use elsewhere. It does
not keep out a program that already runs as the same user here.
"""
import fcntl
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

FOLDER = Path(os.environ.get("WRITER_SECRETS_DIR") or Path.home() / ".local/share/writer-secrets")
NAME, ACTION = re.compile(r"[a-z0-9][a-z0-9-]{0,39}"), re.compile(r"[a-z0-9-]{1,40}/[a-z0-9-]{1,40}")


class Wrong(Exception):
    pass


def creds(*args: str, given: bytes) -> bytes:
    done = subprocess.run(["systemd-creds", "--user", *args], input=given, capture_output=True)
    if done.returncode:
        raise Wrong("systemd-creds could not do it: " + done.stderr.decode(errors="replace").strip()[-200:])
    return done.stdout


def written(path: Path, content: bytes) -> None:
    temporary = path.with_suffix(".tmp")
    with open(os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "wb") as out:
        out.write(content)
    os.replace(temporary, path)


def answer(asked: dict) -> dict:
    index = FOLDER / "index.json"
    kept = json.loads(index.read_text()) if index.exists() else {}
    do, name, action = asked.get("do"), asked.get("name"), asked.get("for")
    if do == "names":
        return {"secrets": [{"name": n, **about} for n, about in sorted(kept.items())]}
    if do in ("keep", "allow", "give") and not (isinstance(action, str) and ACTION.fullmatch(action)):
        raise Wrong("which action it is for is missing")
    if do == "give":
        for n in asked["names"]:
            if n not in kept:
                raise Wrong(f"there is no secret called {n}")
            if action not in kept[n]["for"]:
                raise Wrong(f"{action} may not have {n}")
        return {"values": {n: creds("decrypt", f"--name={n}", "-", "-", given=(FOLDER / f"{n}.cred").read_bytes()).decode() for n in asked["names"]}}
    if not isinstance(name, str) or not NAME.fullmatch(name):
        raise Wrong("a secret's name is small letters, digits and -")
    if do == "keep":
        if name in kept and not asked.get("replace"):
            raise Wrong(f"there is a secret called {name} already")
        written(FOLDER / f"{name}.cred", creds("encrypt", f"--name={name}", "-", "-", given=asked["value"].encode()))
        kept[name] = {"at": time.time(), "for": sorted({*kept.get(name, {}).get("for", []), action})}
    elif name not in kept:
        raise Wrong(f"there is no secret called {name}")
    elif do == "allow":
        kept[name]["for"] = sorted({*kept[name]["for"], action})
    elif do == "forget":
        del kept[name]
        (FOLDER / f"{name}.cred").unlink(missing_ok=True)
    else:
        raise Wrong("that is not something a keeper does")
    written(index, json.dumps(kept).encode())
    return {"ok": True}


def main() -> int:
    FOLDER.mkdir(mode=0o700, parents=True, exist_ok=True)
    with open(FOLDER / "lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            said = answer(json.loads(sys.stdin.readline()))
        except Wrong as exc:
            said = {"wrong": str(exc)}
        except (OSError, ValueError, KeyError, TypeError, AttributeError) as exc:
            said = {"wrong": f"the keeper failed: {type(exc).__name__}"}      # not its text, which may quote what it was given
    print(json.dumps(said))
    return 1 if "wrong" in said else 0


if __name__ == "__main__":
    sys.exit(main())
