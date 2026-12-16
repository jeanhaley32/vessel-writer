#!/usr/bin/env python3
"""Fetch the pinned Typst binary and package cache the ```typst fence compiles with.

    python3 tools/typst_seed.py            # into ~/.local/share/vessel-writer/typst
    python3 tools/typst_seed.py --dest DIR

Everything it fetches is named in backend/extensions/typst/typst.lock with its sha256, and a
download that does not match is refused. This is the one step that needs the network: at compile
time the sandbox has none, so only what is seeded here can ever be imported. Nothing is installed
system-wide and nothing needs root. Run it again after the lock changes; what is already in place
and matches is left alone.
"""
import argparse
import hashlib
import io
import json
import os
import shutil
import sys
import tarfile
import tempfile
import urllib.request
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
LOCK = REPO / "backend" / "extensions" / "typst" / "typst.lock"
DEFAULT_DEST = Path(os.environ.get("WRITER_TYPST_HOME") or "~/.local/share/vessel-writer/typst").expanduser()
PACKAGES_URL = "https://packages.typst.org/preview/{name}-{version}.tar.gz"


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
    dest = ap.parse_args().dest.expanduser()
    lock = json.loads(LOCK.read_text())

    binary = dest / lock["typst"]["version"] / "typst"
    if not binary.is_file():
        print(f"typst {lock['typst']['version']} -> {binary}")
        data = fetch(lock["typst"]["url"], lock["typst"]["sha256"])
        binary.parent.mkdir(parents=True, exist_ok=True)
        extract(data, binary.parent, "r:xz", strip=1, only="typst")
        unpacked = hashlib.sha256(binary.read_bytes()).hexdigest()
        if unpacked != lock["typst"]["binary_sha256"]:
            binary.unlink()
            raise SystemExit(f"the unpacked typst is not the pinned binary (sha256 {unpacked})")
        (binary.parent / "SHA256").write_text(f"{lock['typst']['sha256']}  {lock['typst']['url'].rsplit('/', 1)[1]}\n")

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
