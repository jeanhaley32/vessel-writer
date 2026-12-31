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

    run_action.py --docker IMAGE [...]    in a container that is made for this run and removed after it, where there is no bubblewrap

IMAGE is an image that is there already, by its digest: sha256:... or name@sha256:... (tools/action-image has a Dockerfile). The container has
no network, no mounts, nothing to write to but /work and /tmp in memory, and limits as above. The job goes in on standard input.
"""
import base64
import json
import os
import re
import secrets as chance
import select
import shlex
import shutil
import signal
import subprocess
import sys
import threading
import time
import urllib.parse

KEPT = ("PATH", "HOME", "USER", "LANG", "SSH_AUTH_SOCK", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS", "WRITER_SECRETS_DIR", "DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_CONFIG", "DOCKER_CERT_PATH", "DOCKER_TLS_VERIFY")      # of this program's own environment
LINE, WAITING_MAX = 76, 1 << 16      # where base64 ends a line; what is held back at most
LIMITS = ("MemoryMax=2G", "MemorySwapMax=0", "TasksMax=256", "CPUQuota=400%")


STARTING_S = 15      # for docker to start a container; the guard in it counts the script's own time
PINNED = re.compile(r"(?:[a-z0-9][\w.:/-]*@)?sha256:[0-9a-f]{64}")
LABEL = "writer-action=1"      # on every container, so that one left behind can be found
CONTAINER = ("--rm", "--interactive", "--pull=never", "--label", LABEL, "--log-driver=none", "--network=none", "--ipc=none", "--read-only", "--cap-drop=ALL",
             "--security-opt=no-new-privileges", "--user=65534:65534", "--no-healthcheck", "--memory=2g", "--memory-swap=2g", "--cpus=2", "--pids-limit=256", "--ulimit=core=0",
             "--tmpfs=/work:rw,exec,nosuid,nodev,size=1g,mode=1777", "--tmpfs=/tmp:rw,exec,nosuid,nodev,size=1g,mode=1777", "--workdir=/work", "--entrypoint=python3")
# Process 1 of the container. When it ends the kernel ends all the others, and nothing in there can kill it. It reads the job, and ends when
# the script does, when the time is up, or when its standard input closes, which it does also when whoever started the container is gone.
GUARD = """
import ctypes, json, os, select, signal, subprocess, sys, time
signal.signal(signal.SIGINT, lambda *_: None)      # not ignored, which the script would inherit
ctypes.CDLL(None).prctl(4, 0, 0, 0, 0)
line = b""
while not line.endswith(b"\\n"):
    byte = os.read(0, 1)
    if not byte:
        sys.exit(130)
    line += byte
job = json.loads(line)
script = os.memfd_create("action", 0)
os.write(script, job["script"].encode())
child = subprocess.Popen(["bash", f"/proc/self/fd/{script}"], stdin=subprocess.DEVNULL, stderr=subprocess.STDOUT, pass_fds=(script,), start_new_session=True, cwd="/work",
                         env={"PATH": "/usr/local/bin:/usr/bin:/bin", "HOME": "/work", "LANG": "C.UTF-8", **job["env"]}).pid
until = time.monotonic() + job["timeout_s"]
while True:
    try:
        while (ended := os.waitpid(-1, os.WNOHANG))[0]:
            if ended[0] == child:
                status = os.waitstatus_to_exitcode(ended[1])
                os._exit(status if status >= 0 else 128 - status)
    except ChildProcessError:
        os._exit(125)
    if time.monotonic() > until:
        if select.select([], [1], [], 0)[1]:      # nobody may be reading
            os.write(1, f"\\nStopped: it was still running after {job['timeout_s']} seconds.\\n".encode())
        os._exit(124)
    if select.select([0], [], [], 0.05)[0] and not os.read(0, 1024):
        os._exit(130)
"""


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


def in_sandbox(job: dict, env: dict, output, _):
    """(the process, what ends it), with bubblewrap."""
    if not shutil.which("bwrap"):
        raise ValueError("bubblewrap (bwrap) is not installed on the machine that runs the actions.")
    script = held("action", job["script"].encode())
    options = held("options", b"".join(part.encode() + b"\0" for part in sandbox(env, script)))
    child = subprocess.Popen([*limited(job["timeout_s"]), "bwrap", "--args", str(options), "bash", "/run/action"], stdin=subprocess.DEVNULL,
                             stdout=output, bufsize=0, stderr=subprocess.STDOUT, pass_fds=(script, options), start_new_session=True)

    def end(*_):
        try:
            os.killpg(child.pid, signal.SIGKILL)      # bwrap, and with --die-with-parent all that is in it
        except ProcessLookupError:
            pass
    return child, end


def docker(*args: str, wait_s: int = 4):
    try:
        return subprocess.run(["docker", *args], stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=wait_s)
    except FileNotFoundError:
        raise ValueError("docker is not installed on the machine that runs the actions, or not on its PATH.") from None
    except subprocess.TimeoutExpired:
        raise ValueError("Docker does not answer.") from None


def in_container(job: dict, env: dict, output, image: str):
    """The same with docker. What ends it asks the guard first, by closing its standard input, then docker, by the container's name."""
    if not PINNED.fullmatch(image):
        raise ValueError("The image for the actions has to be named by its digest: sha256:... or name@sha256:...")
    found = docker("image", "inspect", "--format", "{{json .Config.Volumes}}", image, wait_s=15)
    if found.returncode:
        raise ValueError(f"Docker has no image {image} here, or is not running. Nothing is fetched by itself.")
    if found.stdout.strip() not in ("null", "{}", ""):
        raise ValueError("The image for the actions declares volumes, which would be places to write to. Use one without.")
    name = f"writer-action-{chance.token_hex(8)}"
    # Its output goes through here, so that it notices when this program is gone, and holds nothing open that others wait on.
    child = subprocess.Popen(["docker", "run", "--name", name, *CONTAINER, image, "-I", "-c", GUARD], stdin=subprocess.PIPE, stdout=subprocess.PIPE, bufsize=0,
                             stderr=subprocess.STDOUT, start_new_session=True)

    def end(*_):
        child.ended = True
        timer = threading.Timer(4, child.kill)
        timer.daemon = True
        timer.start()      # should docker itself hang
        for does in (child.stdin.close, lambda: docker("kill", name)):
            try:
                does()
            except (OSError, ValueError):
                pass

    def tidy():
        try:
            docker("rm", "--force", name)
        except ValueError:
            pass

    def hand_over(rest: bytes):
        try:
            while rest:
                rest = rest[child.stdin.write(rest):]
        except (OSError, ValueError):      # docker could not start it and says why, or it was stopped
            pass

    # beside the rest, as docker may take a while to read it
    threading.Thread(target=hand_over, args=(json.dumps({"script": job["script"], "env": env, "timeout_s": job["timeout_s"]}).encode() + b"\n",), daemon=True).start()
    child.tidy = tidy
    return child, end


def run(keeper: list[str], image: str) -> int:
    line = b""
    while not line.endswith(b"\n"):      # byte by byte from the descriptor itself, so that nothing is held back from select below
        byte = os.read(0, 1)
        if not byte:
            return 125
        line += byte
    job = json.loads(line)
    env, blank = job["env"], None
    if job.get("secrets"):
        try:
            values = secrets(job, keeper)
        except ValueError as exc:
            print(exc)
            return 125
        env, blank = {**env, **{variable: values[name] for variable, name in job["secrets"].items()}}, Blanker(values)
    start = in_container if image else in_sandbox
    try:
        child, end = start(job, env, subprocess.PIPE if blank else None, image)
    except ValueError as exc:
        print(exc)
        return 125

    def say(data: bytes) -> None:
        sys.stdout.buffer.write(data)
        sys.stdout.flush()

    def ended() -> None:
        """Waits for it, with what it still had to say."""
        if child.stdout:
            while piece := child.stdout.read(65536):
                say(blank(piece) if blank else piece)
        if blank:
            say(blank.rest())
        child.wait()
        if getattr(child, "ended", False):      # a container that was still being made when it was to end
            child.tidy()

    signal.signal(signal.SIGTERM, end)
    until, said = time.monotonic() + job["timeout_s"] + (STARTING_S if image else 0), [child.stdout] if child.stdout else []
    while child.poll() is None:
        if time.monotonic() > until:
            end()
            ended()
            if image:      # the guard would have ended the script before this
                print("\nDocker took too long to start it or to end it.", flush=True)
                return 125
            print(f"\nStopped: it was still running after {job['timeout_s']} seconds.", flush=True)
            return 124
        ready = select.select([0, *said], [], [], 0.1)[0]
        if child.stdout in ready:
            if piece := child.stdout.read(65536):
                say(blank(piece) if blank else piece)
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
    given = dict.fromkeys(("--keeper", "--docker", "--ssh"), "")
    for option, value in zip(sys.argv[1::2], sys.argv[2::2]):
        if option not in given or given[option] or not value or value.startswith("-"):
            sys.exit(f"{option} {value}: see the top of run_action.py")
        given[option] = value
    if not len(sys.argv) % 2:
        sys.exit(f"{sys.argv[-1]} needs a value: see the top of run_action.py")
    if host := given.pop("--ssh"):
        with open(__file__, encoding="utf-8") as own:
            os.execvp("ssh", ["ssh", "-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-o", "ServerAliveInterval=10", host,
                              " ".join(["exec python3 -c", shlex.quote(own.read()), *(f"{option} {shlex.quote(value)}" for option, value in given.items() if value)])])
    sys.exit(run(shlex.split(os.path.expanduser(given["--keeper"])), given["--docker"]))
