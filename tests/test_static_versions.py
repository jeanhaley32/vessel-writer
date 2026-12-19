"""A static file asked for with a ?v= version is kept by the browser for a year (backend/app.py, VersionedStatic), so
the bytes behind a version must never change: a changed file needs a new version in every page or module that loads it.
tests/static_versions.json holds a hash of each file for each version a page or module names. This fails when a
file's content no longer matches the version it is loaded with, or when a reference has no entry yet.

    .venv/bin/python -m unittest discover -s tests -p 'test_static_versions.py'

After changing a static file, change its ?v= where it is loaded, then record the new pair:

    python3 tests/test_static_versions.py --write
"""
import hashlib
import json
import re
import sys
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
STATIC = REPO / "static"
MANIFEST = Path(__file__).resolve().parent / "static_versions.json"
REFERENCE = re.compile(r"""(?P<ref>[A-Za-z0-9_./-]+\.(?:js|mjs|css))\?v=(?P<token>[A-Za-z0-9._-]+)""")


def sources():
    """Every page and script that can name a versioned file, bar the vendored libraries."""
    for path in sorted(STATIC.rglob("*")):
        if path.suffix in (".html", ".js", ".mjs", ".css") and "vendor" not in path.relative_to(STATIC).parts:
            yield path


def resolve(source: Path, ref: str) -> Path:
    """Where a reference points: pages name files from the site root ("static/app.js"), modules by their own folder."""
    if ref.startswith("static/"):
        return REPO / ref
    return (source.parent / ref).resolve()


def references():
    """{ "static/app.js?v=slow2": file } for every versioned reference in the pages and scripts."""
    found = {}
    for source in sources():
        for m in REFERENCE.finditer(source.read_text()):
            target = resolve(source, m["ref"])
            key = f"{target.relative_to(REPO).as_posix()}?v={m['token']}"
            found.setdefault(key, (target, source))
    return found


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


class StaticVersionsTest(unittest.TestCase):
    def test_every_reference_points_at_a_file(self):
        for key, (target, source) in references().items():
            with self.subTest(key=key):
                self.assertTrue(target.is_file(), f"{source.relative_to(REPO)} loads {key}, which is not there")

    def test_a_versioned_file_has_the_content_its_version_was_recorded_with(self):
        recorded = json.loads(MANIFEST.read_text())
        for key, (target, source) in references().items():
            with self.subTest(key=key):
                self.assertIn(key, recorded, f"{key} (loaded by {source.relative_to(REPO)}) has no entry: run python3 tests/test_static_versions.py --write")
                self.assertEqual(digest(target), recorded[key],
                                 f"{target.relative_to(REPO)} changed but is still loaded as {key.split('?v=')[1]}: "
                                 f"give it a new ?v= in {source.relative_to(REPO)}, then run python3 tests/test_static_versions.py --write")

    def test_the_manifest_lists_nothing_that_is_not_loaded(self):
        stale = sorted(set(json.loads(MANIFEST.read_text())) - set(references()))
        self.assertEqual(stale, [], "run python3 tests/test_static_versions.py --write to drop them")


def write():
    recorded = json.loads(MANIFEST.read_text()) if MANIFEST.exists() else {}
    fresh = {key: digest(target) for key, (target, _) in references().items()}
    changed = sorted(k for k in fresh if k in recorded and recorded[k] != fresh[k])
    if changed:
        sys.exit("changed without a new ?v=, not recorded:\n  " + "\n  ".join(changed))
    MANIFEST.write_text(json.dumps(dict(sorted(fresh.items())), indent=2) + "\n")
    print(f"{len(fresh)} versioned files recorded")


if __name__ == "__main__":
    if "--write" in sys.argv:
        write()
    else:
        unittest.main()
