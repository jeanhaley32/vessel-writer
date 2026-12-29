"""Content-addressed blob store.

Every version of a document is stored as an immutable blob named by the
SHA-256 of its content. This is the heart of the design (see docs/storage.md):
  - change detection is free: same content -> same hash -> nothing to do;
  - version history is free: a new save is just a new blob, nothing overwritten;
  - dedup is free: identical content stored once.

Blobs live as flat hash-named files under <root>/blobs/, so the whole corpus
is trivially serialized on disk and ingestible without the app running.
"""
from __future__ import annotations

import gzip
import hashlib
import os
import re
import zlib
from pathlib import Path

_GZIP_MAGIC = b"\x1f\x8b"
_DIGEST = re.compile(r"^[0-9a-f]{64}$")


class BlobDamaged(OSError):
    """A blob that cannot be read, or does not hold what its name says. An OSError, as any failure to read is."""


def _sync_folder(folder: Path) -> None:
    """Make the names in `folder` last through a power cut."""
    fd = os.open(folder, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


class BlobStore:
    def __init__(self, root: Path):
        self.dir = Path(root) / "blobs"
        self.dir.mkdir(parents=True, exist_ok=True)

    def _path(self, digest: str) -> Path:
        # A digest becomes a filesystem path, so only a real one may.
        if not _DIGEST.match(digest):
            raise ValueError("not a sha256 digest")
        # shard by first 2 hex chars to keep directories small at scale
        return self.dir / digest[:2] / digest

    def put(self, content: bytes) -> str:
        """Store content, return its sha256 hex digest. Idempotent.

        The digest is always the hash of the ORIGINAL (uncompressed) content, so
        content-addressing is unchanged; blobs are just gzip-compressed at rest
        (markdown compresses ~3-5x). A blob already on disk is rewritten only
        if it is damaged, so legacy uncompressed blobs stay as they are and
        remain readable."""
        digest = hashlib.sha256(content).hexdigest()
        p = self._path(digest)
        if not self._is_whole(digest):
            new_folder = not p.parent.exists()
            p.parent.mkdir(parents=True, exist_ok=True)
            tmp = p.with_suffix(".tmp")           # atomic write: temp then rename
            with open(tmp, "wb") as f:
                f.write(gzip.compress(content, compresslevel=6, mtime=0))
                f.flush()
                os.fsync(f.fileno())              # or a power cut can leave the name with nothing under it
            os.replace(tmp, p)
            _sync_folder(p.parent)
            if new_folder:
                _sync_folder(self.dir)
        return digest

    def _is_whole(self, digest: str) -> bool:
        try:
            self.get(digest)
        except BlobDamaged:
            return False
        return True

    def get(self, digest: str) -> bytes:
        """The content named by `digest`. BlobDamaged when it cannot be had exactly; never something else."""
        try:
            raw = self._path(digest).read_bytes()
        except OSError as e:
            raise BlobDamaged(f"blob {digest[:12]} cannot be read ({type(e).__name__})") from e
        # New blobs are gzip; legacy blobs are raw. Decompress only when the
        # gzip magic is present AND the result hashes back to the digest — so a
        # (near-impossible) raw file that happens to start with the magic can
        # never be mis-decoded.
        if raw[:2] == _GZIP_MAGIC:
            try:
                dec = gzip.decompress(raw)
                if hashlib.sha256(dec).hexdigest() == digest:
                    return dec
            except (OSError, EOFError, zlib.error):      # cut short, or not what gzip wrote
                pass
        if hashlib.sha256(raw).hexdigest() != digest:
            raise BlobDamaged(f"blob {digest[:12]} does not hold what its name says")
        return raw

    def size(self, digest: str) -> int:
        """Bytes the blob takes on disk, 0 if it is not there."""
        try:
            return self._path(digest).stat().st_size
        except OSError:
            return 0

    def has(self, digest: str) -> bool:
        return self._path(digest).exists()
