#!/usr/bin/env python3
"""Runs one action in a sandbox that is thrown away after it: what WRITER_ACTIONS_RUNNER names (docs/actions.md).

    run_action.py               here
    run_action.py --keeper COMMAND [--ssh HOST]    with the program that keeps the secrets on the machine that runs the script
    run_action.py --ssh HOST    on another machine, which needs python3 and bubblewrap and nothing of the writer's

The job is one line of JSON on standard input: {"script", "env": {NAME: value}, "timeout_s"}, and for one that is given secrets
"secrets": {NAME: name of the secret} and "action", its id. The keeper is asked for those here, so they are never in the job, and
what the script prints has [name] wherever a value would be (as it is, or in base64 or URL form). What the script prints comes out
on standard output, and its exit status is this program's (124: it ran out of time; 125: it could not be started). Standard
input stays open while it runs: when it closes, because the owner pressed Stop or the writer is gone, the script is killed.

In the sandbox there is /usr, read-only, an empty /work to write in, and nothing else of the machine: no home, no network, no
other processes. Where systemd is at hand it also has limits on memory, processor and the number of processes.
"""
import base64
import json
import os
import re
import select
import shlex
import shutil
import signal
import subprocess
import sys
import time
import urllib.parse

KEPT = ("PATH", "HOME", "USER", "LANG", "SSH_AUTH_SOCK", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS", "WRITER_SECRETS_DIR")      # of this program's own environment
LINE, WAITING_MAX = 76, 1 << 16      # where base64 ends a line; what is held back at most
LIMITS = ("MemoryMax=2G", "MemorySwapMax=0", "TasksMax=256", "CPUQuota=400%")


def held(name: str, content: bytes) -> int:
    """A descriptor that `content` can be read from."""
    fd = os.memfd_create(name)
    os.write(fd, content)
    os.lseek(fd, 0, os.SEEK_SET)
    return fd


def sandbox(env: dict, script_fd: int) -> list[str]:
    """The options for bwrap. They hold the owner's inputs, so they are handed over in a file: as arguments they would go through
    systemd-run, which puts its own environment in where it reads ${NAME}."""
    command = ["--unshare-all", "--die-with-parent", "--new-session", "--clearenv", "--ro-bind", "/usr", "/usr"]
    for name in ("bin", "sbin", "lib", "lib64"):
        if os.path.islink("/" + name):
            command += ["--symlink", os.readlink("/" + name), "/" + name]
        elif os.path.isdir("/" + name):
            command += ["--ro-bind", "/" + name, "/" + name]
    for path in ("/etc/alternatives", "/etc/ld.so.cache"):
        command += ["--ro-bind-try", path, path]
    command += ["--proc", "/proc", "--dev", "/dev", "--size", str(1 << 30), "--tmpfs", "/tmp", "--size", str(1 << 30), "--tmpfs", "/work", "--chdir", "/work"]
    for name, value in {"PATH": "/usr/local/bin:/usr/bin:/bin", "HOME": "/work", "LANG": "C.UTF-8", **env}.items():
        command += ["--setenv", name, value]
    return [*command, "--ro-bind-data", str(script_fd), "/run/action"]


def limited(timeout_s: int) -> list[str]:
    runtime = os.environ.get("XDG_RUNTIME_DIR") or f"/run/user/{os.getuid()}"
    if not shutil.which("systemd-run") or not os.path.exists(runtime + "/systemd/private"):
        return []
    os.environ["XDG_RUNTIME_DIR"] = runtime
    return ["systemd-run", "--user", "--scope", "--quiet", "--collect", *(part for limit in (*LIMITS, f"RuntimeMaxSec={timeout_s + 5}") for part in ("-p", limit)), "--"]


class Blanker:
    """Takes the secrets out of what is printed, also where one comes in two pieces. What could be the beginning of one waits for the rest."""

    def __init__(self, secrets: dict):
        self.labels, self.waiting = {}, b""
        for name, value in secrets.items():
            encoded = base64.b64encode(value.encode()).decode().rstrip("=")
            for form in (value, urllib.parse.quote(value, safe=""), encoded, "\n".join(encoded[i:i + LINE] for i in range(0, len(encoded), LINE))):
                self.labels[form.encode()] = f"[{name}]".encode()
        self.found = re.compile(b"(?=(" + b"|".join(map(re.escape, sorted(self.labels, key=len, reverse=True))) + b"))")
        self.longest = max(map(len, self.labels))

    def __call__(self, piece: bytes) -> bytes:
        data = self.waiting + piece
        hold = next((i for i in range(max(0, len(data) - self.longest + 1), len(data)) if any(v.startswith(data[i:]) for v in self.labels)), len(data))
        spans = self.spans(data, hold)
        if spans and spans[-1][1] > hold:      # another may begin within it: it waits as a whole
            hold = spans.pop()[0]
        said, self.waiting = self.blanked(data[:hold], spans), data[hold:]
        return said if len(self.waiting) <= WAITING_MAX else said + self.rest()

    def spans(self, data: bytes, until: int) -> list:
        """[from, to, label] of all there is to blank that begins before `until`; those that overlap are one."""
        spans = []
        for match in self.found.finditer(data):
            start, end = match.start(), match.end(1)
            if start >= until:
                break
            if spans and start < spans[-1][1]:
                spans[-1][1] = max(end, spans[-1][1])
            else:
                spans.append([start, end, self.labels[match[1]]])
        return spans

    @staticmethod
    def blanked(data: bytes, spans: list) -> bytes:
        out, at = [], 0
        for start, end, label in spans:
            out += [data[at:start], label]
            at = end
        return b"".join([*out, data[at:]])

    def rest(self) -> bytes:
        data, self.waiting = self.waiting, b""
        return self.blanked(data, self.spans(data, len(data)))


def secrets(job: dict, keeper: list[str]) -> dict[str, str]:
    """name → value, from the keeper. ValueError says in words why not."""
    if not keeper:
        raise ValueError("The machine that runs the actions has no keeper for secrets.")
    try:
        done = subprocess.run(keeper, input=json.dumps({"do": "give", "names": sorted(set(job["secrets"].values())), "for": job["action"]}).encode() + b"\n", stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=20)
        said = json.loads(done.stdout)
    except (OSError, ValueError, subprocess.TimeoutExpired):
        raise ValueError("The keeper of the secrets does not answer.") from None
    if "wrong" in said:
        raise ValueError(f"No secret was given: {said['wrong']}.")
    return said["values"]


def run(keeper: list[str]) -> int:
    line = b""
    while not line.endswith(b"\n"):      # byte by byte from the descriptor itself, so that nothing is held back from select below
        byte = os.read(0, 1)
        if not byte:
            return 125
        line += byte
    job = json.loads(line)
    if not shutil.which("bwrap"):
        print("bubblewrap (bwrap) is not installed on the machine that runs the actions.")
        return 125
    env, blank = job["env"], None
    if job.get("secrets"):
        try:
            values = secrets(job, keeper)
        except ValueError as exc:
            print(exc)
            return 125
        env, blank = {**env, **{variable: values[name] for variable, name in job["secrets"].items()}}, Blanker(values)
    script = held("action", job["script"].encode())
    options = held("options", b"".join(part.encode() + b"\0" for part in sandbox(env, script)))
    child = subprocess.Popen([*limited(job["timeout_s"]), "bwrap", "--args", str(options), "bash", "/run/action"], stdin=subprocess.DEVNULL,
                             stdout=subprocess.PIPE if blank else None, bufsize=0, stderr=subprocess.STDOUT, pass_fds=(script, options), start_new_session=True)

    def end(*_):
        try:
            os.killpg(child.pid, signal.SIGKILL)      # bwrap, and with --die-with-parent all that is in it
        except ProcessLookupError:
            pass

    def say(data: bytes) -> None:
        sys.stdout.buffer.write(data)
        sys.stdout.flush()

    def ended() -> None:
        """Waits for it, with what it still had to say."""
        if blank:
            while piece := child.stdout.read(65536):
                say(blank(piece))
            say(blank.rest())
        child.wait()

    signal.signal(signal.SIGTERM, end)
    until, said = time.monotonic() + job["timeout_s"], [child.stdout] if blank else []
    while child.poll() is None:
        if time.monotonic() > until:
            end()
            ended()
            print(f"\nStopped: it was still running after {job['timeout_s']} seconds.", flush=True)
            return 124
        ready = select.select([0, *said], [], [], 0.1)[0]
        if child.stdout in ready:
            if piece := child.stdout.read(65536):
                say(blank(piece))
            else:
                said = []
        if 0 in ready and not os.read(0, 1024):
            end()
            ended()
            return 130
    ended()
    return child.returncode if child.returncode >= 0 else 128 - child.returncode


if __name__ == "__main__":
    for name in set(os.environ) - set(KEPT):
        del os.environ[name]
    args = sys.argv[1:]
    keeper = args[1] if args[:1] == ["--keeper"] and len(args) > 1 else ""
    args = args[2:] if keeper else args
    if args[:1] == ["--ssh"] and len(args) == 2 and not args[1].startswith("-"):
        with open(__file__, encoding="utf-8") as own:
            os.execvp("ssh", ["ssh", "-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-o", "ServerAliveInterval=10", args[1], "exec python3 -c " + shlex.quote(own.read()) + (" --keeper " + shlex.quote(keeper) if keeper else "")])
    sys.exit(run(shlex.split(os.path.expanduser(keeper))))
