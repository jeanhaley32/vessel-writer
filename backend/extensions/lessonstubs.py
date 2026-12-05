"""Stub commands for the Laptop: scripted programs the lesson drops into the practice container ahead of the real ones.

A lesson script may carry a "stubs" list. Each stub becomes a bash script at /work/.stubs/bin/<command> inside the
container named by LESSON_LAPTOP_CONTAINER, found first on PATH (the installer writes /work/.profile), so `telnet closet`
or `dial 212-555-0199` plays a transcript while ls, grep and the rest stay real. A stub that reaches its end appends its
flag to /work/.stubs/flags; lessonscript.flags() reads that file through podman, so the story's when/unless see it.

    {"stubs": [{"id": "closet", "command": "telnet", "args": "closet|10\\.0\\.0\\.5", "set": "closet_login_seen",
                "miss": "telnet: could not resolve %s: Name or service not known",
                "steps": [
                  {"print": "Trying 10.0.0.5...", "pause": 0.8},
                  {"print": "Connected to closet.\\nEscape character is '^]'.", "pause": 0.4},
                  {"type": "\\nThe Closet  *  Slackware 3.6  *  no warranty\\n", "pause": 0.2},
                  {"ask": "login: ", "accept": "^guest$", "wrong": "Login incorrect", "tries": 3},
                  {"ask": "Password:", "accept": ".*", "secret": true},
                  {"print": "Last login: Fri Nov  6 03:41:07 1998 from 198.51.100.23"},
                  {"shell": {"prompt": "closet:~$ ", "commands": {"who": "guest  ttyp0  Nov  6 17:52 (10.0.0.9)", "last": "..."},
                             "exit": ["logout", "exit"], "unknown": "%s: command not found"}},
                  {"print": "Connection closed by foreign host."}
                ]}]}

Episodes are seeded the same way, spoiler-free: the seed scripts beside the script (seed/*.sh, run by seed-all.sh with HOME
pointed at /work/.stubs/vault) build every episode folder out of sight, and an episode's folder is moved into /work/nyc98 only
when its ep<N>_started flag is set (lessonscript calls release()). The player's own copies are never overwritten: a folder that is
already in place is left alone.

Step kinds: print (a line, "pause" seconds after), type (the same, typed out like a slow modem), ask (a prompt; "accept" is a
bash regex; "wrong" prints on a miss; after "tries" misses the stub ends without its flag; "secret" hides the typing),
shell (a tiny prompt with a fixed command table until one of "exit"), run (a real command line to execute, for a stub that
wraps something real). "args" is a bash regex the arguments must match, else "miss" prints with the arguments and nothing
else happens. Everything the player types stays inside the container; no stub ever reaches a network.
"""
from __future__ import annotations

import json
import logging
import os
import pathlib
import re
import shlex
import subprocess
import threading
import time

log = logging.getLogger("vessel-writer.lessonstubs")
BIN = "/work/.stubs/bin"
SEED = "/work/.stubs/seed"
VAULT = "/work/.stubs/vault"
WORK = "/work/nyc98"
_released: set[str] = set()
FLAGS = "/work/.stubs/flags"
PROFILE_LINE = 'export PATH=/work/.stubs/bin:$PATH   # lesson stubs first'
PROMPT_LINE = "export PS1='" + os.environ.get("LESSON_LAPTOP_PROMPT", "jean@laptop:\\w\\$ ") + "'   # lesson prompt"
NAME = re.compile(r"^[a-z][a-z0-9_.-]{0,30}$")
_lock = threading.Lock()
_flags_cache: tuple[float, set[str]] = (0.0, set())
_installed_sig: str | None = None


def container() -> str:
    return os.environ.get("LESSON_LAPTOP_CONTAINER", "").strip()


def _q(s: str) -> str:
    return shlex.quote(str(s))


def _lines(text: str) -> list[str]:
    return str(text).split("\n")


def _fmt(text: str, var: str) -> str:
    """A quoted bash string with every %s replaced by the variable's value."""
    parts = str(text).split("%s")
    return '"' + ('"' + var + '"').join(p.replace("\\", "\\\\").replace('"', '\\"').replace("$", "\\$").replace("`", "\\`") for p in parts) + '"'


def render(stub: dict) -> str:
    """The bash script for one stub."""
    out = ["#!/bin/bash", "# a lesson stub: scripted, local, harmless", "set -u", "IFS=$' \\t\\n'",
           'FLAGS=' + _q(FLAGS), "args=\"$*\"",
           "say() { printf '%s\\n' \"$1\"; }",
           "slow() { local s=\"$1\" i; for ((i=0; i<${#s}; i++)); do printf '%s' \"${s:i:1}\"; sleep 0.012; done; printf '\\n'; }",
           "done_flag() { mkdir -p \"$(dirname \"$FLAGS\")\"; printf '%s %s\\n' \"$1\" \"$(date +%s)\" >> \"$FLAGS\"; }"]
    if stub.get("args"):
        # arguments the stub is not for go to the real command when there is one further down the PATH; else the miss line
        out.append(f'argre={_q(stub["args"])}; if ! [[ "$args" =~ $argre ]]; then real=$(type -aP {_q(stub["command"])} 2>/dev/null | grep -v "^/work/.stubs/" | head -n 1); '
                   f'if [ -n "$real" ]; then exec "$real" "$@"; fi; say {_fmt(stub.get("miss") or "%s: unknown host", "$args")}; exit 1; fi')
    for n, step in enumerate(stub.get("steps") or []):
        if "print" in step or "type" in step:
            fn = "slow" if "type" in step else "say"
            for line in _lines(step.get("type", step.get("print"))):
                out.append(f"{fn} {_q(line)}")
            if step.get("pause"):
                out.append(f"sleep {float(step['pause']):.2f}")
        elif "ask" in step:
            tries = int(step.get("tries") or 3)
            flag = "-rs" if step.get("secret") else "-r"
            out += [f"ok=0; for ((t=0; t<{tries}; t++)); do",
                    f"  read {flag} -p {_q(step['ask'])} ans || exit 0",
                    "  [ -n \"${ans+x}\" ] || ans=''"]
            if step.get("secret"):
                out.append("  printf '\\n'")
            out += [f"  ansre={_q(step.get('accept') or '.*')}; if [[ \"$ans\" =~ $ansre ]]; then ok=1; break; fi",
                    f"  say {_q(step.get('wrong') or 'Try again.')}",
                    "done",
                    "[ \"$ok\" = 1 ] || exit 1"]
            if step.get("pause"):
                out.append(f"sleep {float(step['pause']):.2f}")
        elif "shell" in step:
            sh = step["shell"] or {}
            exits = sh.get("exit") or ["exit", "logout"]
            out.append(f"while read -r -e -p {_q(sh.get('prompt') or '$ ')} line; do")
            out.append("  cmd=\"${line%% *}\"; [ -z \"$line\" ] && continue")
            out.append("  case \"$cmd\" in")
            out.append("    " + "|".join(_q(e) for e in exits) + ") break ;;")
            for name, text in (sh.get("commands") or {}).items():
                body = " ".join(f"say {_q(l)};" for l in _lines(text))
                out.append(f"    {_q(name)}) {body} ;;")
            out.append(f"    *) say {_fmt(sh.get('unknown') or '%s: command not found', '$cmd')} ;;")
            out.append("  esac")
            out.append("done")
        elif "run" in step:
            out.append(str(step["run"]))
    if stub.get("set"):
        out.append(f"done_flag {_q(stub['set'])}")
    out.append("exit 0")
    return "\n".join(out) + "\n"


def _podman(script: str, stdin: str | None = None, timeout: int = 20) -> subprocess.CompletedProcess:
    return subprocess.run(["podman", "exec", "-i", container(), "sh", "-c", script], input=stdin, text=True,
                          capture_output=True, timeout=timeout)


def install(stubs: list[dict]) -> list[str]:
    """Write every stub into the container (replacing the set that was there) and make sure the login shell finds them first.
    Returns the commands installed. Does nothing without a container."""
    c = container()
    if not c:
        return []
    good = [s for s in stubs if isinstance(s, dict) and NAME.match(str(s.get("command") or ""))]
    bundle = {s["command"]: render(s) for s in good}
    payload = json.dumps(bundle)
    script = (
        "set -e; mkdir -p " + BIN + "; cd " + BIN + "; "
        "for f in *; do [ -e \"$f\" ] && rm -f \"$f\"; done; "
        "while IFS= read -r name; do IFS= read -r body; printf '%s' \"$body\" | base64 -d > \"$name\"; chmod 755 \"$name\"; done; "
        "grep -qF 'lesson stubs first' /work/.profile 2>/dev/null || printf '%s\\n' " + _q(PROFILE_LINE) + " >> /work/.profile; "
        "grep -v 'lesson prompt' /work/.profile > /work/.profile.new 2>/dev/null; printf '%s\\n' " + _q(PROMPT_LINE) + " >> /work/.profile.new; mv /work/.profile.new /work/.profile; "
        "ls " + BIN
    )
    import base64
    feed = "".join(f"{name}\n{base64.b64encode(body.encode()).decode()}\n" for name, body in bundle.items())
    r = _podman(script, stdin=feed)
    if r.returncode != 0:
        log.warning("stub install failed: %s", (r.stderr or r.stdout).strip()[:300])
        return []
    return r.stdout.split()


def seed(script_dir) -> str:
    """Copy the seed scripts in and run them into the vault; then put in place every episode already started. Idempotent."""
    c = container()
    sdir = pathlib.Path(script_dir) / "seed"
    if not c or not sdir.is_dir():
        return "no seeds"
    import base64
    files = sorted(sdir.glob("*.sh"))
    feed = "".join(f"{f.name}\n{base64.b64encode(f.read_bytes()).decode()}\n" for f in files)
    script = (
        "set -e; mkdir -p " + SEED + " " + VAULT + " " + WORK + "; cd " + SEED + "; "
        "while IFS= read -r name; do IFS= read -r body; printf '%s' \"$body\" | base64 -d > \"$name\"; chmod 755 \"$name\"; done; "
        "HOME=" + VAULT + " sh " + SEED + "/seed-all.sh >/dev/null 2>&1 && echo seeded || echo seed-failed"
    )
    r = _podman(script, stdin=feed, timeout=120)
    return (r.stdout or r.stderr).strip()[-200:]


def release(flags) -> list[str]:
    """Move into /work/nyc98 the episode folders whose ep<N>_started flag is among `flags`, if the vault has them."""
    c = container()
    eps = sorted({m.group(1) for f in flags for m in [re.match(r"^ep(\d+)_started$", str(f))] if m}, key=int)
    todo = [e for e in eps if e not in _released]
    if not c or not todo:
        return []
    moves = "; ".join(f"[ -d {VAULT}/nyc98/ep{e} ] && [ ! -e {WORK}/ep{e} ] && mv {VAULT}/nyc98/ep{e} {WORK}/ep{e} && echo ep{e}" for e in todo)
    try:
        r = _podman("mkdir -p " + WORK + "; " + moves + "; true", timeout=20)
    except (OSError, subprocess.SubprocessError):
        return []
    with _lock:
        _released.update(todo)
    return r.stdout.split()


def sync(script: dict) -> None:
    """Install the script's stubs once per distinct set; called when the script loads or changes."""
    global _installed_sig
    stubs = script.get("stubs") or []
    sig = json.dumps(stubs, sort_keys=True)
    with _lock:
        if sig == _installed_sig or not container():
            return
        _installed_sig = sig
    try:
        names = install(stubs)
        log.info("lesson stubs installed: %s", ", ".join(names) or "none")
        if script.get("_dir"):
            log.info("lesson seeds: %s", seed(script["_dir"]))
    except (OSError, subprocess.SubprocessError) as exc:
        log.warning("stub install error: %s", exc)


def flags(max_age: float = 2.0) -> set[str]:
    """The flags stubs have set in the container, read at most every `max_age` seconds; empty without a container."""
    global _flags_cache
    if not container():
        return set()
    now = time.monotonic()
    with _lock:
        if now - _flags_cache[0] < max_age:
            return set(_flags_cache[1])
    try:
        r = _podman("cat " + FLAGS + " 2>/dev/null || true", timeout=5)
        found = {line.split()[0] for line in r.stdout.splitlines() if line.strip()}
    except (OSError, subprocess.SubprocessError):
        found = set()
    with _lock:
        _flags_cache = (now, found)
    return set(found)


def reset_flags() -> None:
    """Forget what stubs have set (a new lesson, or the player starting over)."""
    global _flags_cache
    if container():
        try:
            _podman("rm -f " + FLAGS, timeout=5)
        except (OSError, subprocess.SubprocessError):
            pass
    with _lock:
        _flags_cache = (0.0, set())
