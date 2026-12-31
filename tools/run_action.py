#!/usr/bin/env python3
"""Runs one action in a sandbox that is thrown away after it: what WRITER_ACTIONS_RUNNER names (docs/actions.md).

    run_action.py               here
    run_action.py --ssh HOST    on another machine, which needs python3 and bubblewrap and nothing of the writer's

The job is one line of JSON on standard input: {"script", "env": {NAME: value}, "timeout_s"}. What the script prints comes out
on standard output, and its exit status is this program's (124: it ran out of time; 125: it could not be started). Standard
input stays open while it runs: when it closes, because the owner pressed Stop or the writer is gone, the script is killed.

In the sandbox there is /usr, read-only, an empty /work to write in, and nothing else of the machine: no home, no network, no
other processes. Where systemd is at hand it also has limits on memory, processor and the number of processes.
"""
import json
import os
import select
import shlex
import shutil
import signal
import subprocess
import sys
import time

LIMITS = ("MemoryMax=2G", "MemorySwapMax=0", "TasksMax=256", "CPUQuota=400%")


def sandbox(env: dict, script_fd: int) -> list[str]:
    command = ["bwrap", "--unshare-all", "--die-with-parent", "--new-session", "--clearenv", "--ro-bind", "/usr", "/usr"]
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
    return [*command, "--ro-bind-data", str(script_fd), "/run/action", "bash", "/run/action"]


def limited() -> list[str]:
    runtime = os.environ.get("XDG_RUNTIME_DIR") or f"/run/user/{os.getuid()}"
    if not shutil.which("systemd-run") or not os.path.exists(runtime + "/systemd/private"):
        return []
    os.environ["XDG_RUNTIME_DIR"] = runtime
    return ["systemd-run", "--user", "--scope", "--quiet", "--collect", *(part for limit in LIMITS for part in ("-p", limit)), "--"]


def run() -> int:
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
    script = os.memfd_create("action")
    os.write(script, job["script"].encode())
    os.lseek(script, 0, os.SEEK_SET)
    child = subprocess.Popen(limited() + sandbox(job["env"], script), stdin=subprocess.DEVNULL, stderr=subprocess.STDOUT, pass_fds=(script,), start_new_session=True)

    def end(*_):
        try:
            os.killpg(child.pid, signal.SIGKILL)      # bwrap, and with --die-with-parent all that is in it
        except ProcessLookupError:
            pass

    signal.signal(signal.SIGTERM, end)
    until = time.monotonic() + job["timeout_s"]
    while child.poll() is None:
        if time.monotonic() > until:
            end()
            child.wait()
            print(f"\nStopped: it was still running after {job['timeout_s']} seconds.", flush=True)
            return 124
        if select.select([0], [], [], 0.1)[0] and not os.read(0, 1024):
            end()
            child.wait()
            return 130
    return child.returncode if child.returncode >= 0 else 128 - child.returncode


if __name__ == "__main__":
    if sys.argv[1:2] == ["--ssh"] and len(sys.argv) == 3 and not sys.argv[2].startswith("-"):
        with open(__file__, encoding="utf-8") as own:
            os.execvp("ssh", ["ssh", "-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-o", "ServerAliveInterval=10", sys.argv[2], "exec python3 -c " + shlex.quote(own.read())])
    sys.exit(run())
