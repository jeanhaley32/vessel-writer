#!/usr/bin/env python3
"""Fetch the pinned Typst binary and package cache the ```typst fence compiles with.

    python3 tools/typst_seed.py            # into ~/.local/share/vessel-writer/typst
    python3 tools/typst_seed.py --dest DIR

Everything it fetches is named in backend/extensions/typst/typst.lock with its sha256, and a
download that does not match is refused. The Typst binary is the lock's asset for this machine's
platform (Linux and macOS, x86_64 and arm64; --target names another one); the packages are plain
Typst source and the same everywhere. This is the one step that needs the network: at compile
time the sandbox has none, so only what is seeded here can ever be imported. Nothing is installed
system-wide and nothing needs root. Run it again after the lock changes; what is already in place
and matches is left alone.
"""
import argparse
import hashlib
import io
import json
import os
import platform
import shutil
import subprocess
import sys
import tarfile
import tempfile
import urllib.request
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
LOCK = REPO / "backend" / "extensions" / "typst" / "typst.lock"
DEFAULT_DEST = Path(os.environ.get("WRITER_TYPST_HOME") or "~/.local/share/vessel-writer/typst").expanduser()
PACKAGES_URL = "https://packages.typst.org/preview/{name}-{version}.tar.gz"


# (platform.system(), platform.machine()) -> the target triple Typst names its release assets by
TARGETS = {
    ("Linux", "x86_64"): "x86_64-unknown-linux-musl",
    ("Linux", "amd64"): "x86_64-unknown-linux-musl",
    ("Linux", "aarch64"): "aarch64-unknown-linux-musl",
    ("Linux", "arm64"): "aarch64-unknown-linux-musl",
    ("Darwin", "arm64"): "aarch64-apple-darwin",
    ("Darwin", "aarch64"): "aarch64-apple-darwin",
    ("Darwin", "x86_64"): "x86_64-apple-darwin",
}


def target_triple(system: str | None = None, machine: str | None = None) -> str:
    system, machine = system or platform.system(), (machine or platform.machine()).lower()
    try:
        return TARGETS[(system, machine)]
    except KeyError:
        have = ", ".join(sorted(set(TARGETS.values())))
        raise SystemExit(f"no pinned typst for {system} {machine}. Supported: {have}")


def asset_for(lock: dict, triple: str) -> dict:
    try:
        return lock["typst"]["assets"][triple]
    except KeyError:
        have = ", ".join(sorted(lock["typst"]["assets"]))
        raise SystemExit(f"typst.lock has no typst {lock['typst']['version']} for {triple}. It has: {have}")


def clear_quarantine(binary: Path, run=subprocess.run) -> bool:
    """Take the macOS download-quarantine mark off the unpacked binary, if it carries one. Only that
    file, only that attribute; a missing xattr tool or a missing mark is not an error. True if removed."""
    if platform.system() != "Darwin":
        return False
    mode = binary.stat().st_mode
    try:
        if run(["xattr", "-p", "com.apple.quarantine", str(binary)], capture_output=True).returncode != 0:
            return False
        binary.chmod(mode | 0o200)          # removing an attribute is a write to the file
        try:
            return run(["xattr", "-d", "com.apple.quarantine", str(binary)], capture_output=True).returncode == 0
        finally:
            binary.chmod(mode)
    except OSError:
        return False


def fetch(url: str, sha256: str) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": "vessel-writer-typst-seed"})
    with urllib.request.urlopen(request, timeout=60) as response:
        data = response.read()
    got = hashlib.sha256(data).hexdigest()
    if got != sha256:
        raise SystemExit(f"refusing {url}\n  expected sha256 {sha256}\n  got      sha256 {got}")
    return data


def extract(data: bytes, dest: Path, mode: str, strip: int = 0, only: str | None = None) -> None:
    with tarfile.open(fileobj=io.BytesIO(data), mode=mode) as tar:
        for member in tar.getmembers():
            parts = Path(member.name).parts[strip:]
            if only is not None and parts != (only,):
                continue
            if not parts or ".." in parts or Path(member.name).is_absolute():
                continue
            if not (member.isfile() or member.isdir()):
                continue      # no links or devices from a tarball
            target = dest.joinpath(*parts) if only is None else dest / only
            if member.isdir():
                target.mkdir(parents=True, exist_ok=True)
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(tar.extractfile(member).read())
            target.chmod(0o555 if member.mode & 0o111 else 0o444)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--dest", type=Path, default=DEFAULT_DEST)
    ap.add_argument("--target", help="a target triple from typst.lock, instead of this machine's")
    args = ap.parse_args()
    dest = args.dest.expanduser()
    lock = json.loads(LOCK.read_text())
    asset = asset_for(lock, args.target or target_triple())

    binary = dest / lock["typst"]["version"] / "typst"
    if not binary.is_file():
        print(f"typst {lock['typst']['version']} -> {binary}")
        data = fetch(asset["url"], asset["sha256"])
        binary.parent.mkdir(parents=True, exist_ok=True)
        extract(data, binary.parent, "r:xz", strip=1, only="typst")
        unpacked = hashlib.sha256(binary.read_bytes()).hexdigest()
        if unpacked != asset["binary_sha256"]:
            binary.unlink()
            raise SystemExit(f"the unpacked typst is not the pinned binary (sha256 {unpacked})")
        (binary.parent / "SHA256").write_text(f"{asset['sha256']}  {asset['url'].rsplit('/', 1)[1]}\n")
        if clear_quarantine(binary):
            print("cleared com.apple.quarantine from", binary)

    for pkg in lock["packages"]:
        where = dest / "packages" / "preview" / pkg["name"] / pkg["version"]
        if (where / "typst.toml").is_file():
            continue
        print(f"@preview/{pkg['name']}:{pkg['version']} -> {where}")
        data = fetch(PACKAGES_URL.format(**pkg), pkg["sha256"])
        scratch = Path(tempfile.mkdtemp(prefix="typst-seed-", dir=dest))
        try:
            extract(data, scratch, "r:gz")
            where.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(scratch), str(where))
        finally:
            shutil.rmtree(scratch, ignore_errors=True)
    print("seeded:", dest)


if __name__ == "__main__":
    sys.exit(main())
