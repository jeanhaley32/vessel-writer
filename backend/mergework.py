"""The merge of a whole-document write into a live session, done away from the server's event loop.

The server hands over a snapshot of the session's Yjs document and the text to
write. Here a copy of that document is rebuilt under the session's own client
id, the exact splices are applied to it, and what comes back is ready to use:
the update to broadcast, the whole new state, and where Rodin's cursor goes.
The server then only swaps the state in and replays any tab edits that arrived
meanwhile, which costs one decode of the document however many splices there
were. Applying splices to the live document instead costs time in proportion
to splices times document size, which at a sweeping edit of a big document
runs to seconds.

This module is what the merge worker process imports, and it imports nothing
of the server's.
"""
from __future__ import annotations

import hashlib
import math
import os
import threading
import time
from pathlib import Path

import pycrdt
from pycrdt import Doc, Text

import textdiff


def _fingerprint() -> str:
    """The source this process loaded for the worker's code, as a hash."""
    digest = hashlib.sha256(pycrdt.__version__.encode())
    for module in (__file__, textdiff.__file__):
        digest.update(Path(module).read_bytes())
    return digest.hexdigest()


FINGERPRINT = _fingerprint()
PARENT_POLL_SECONDS = 1.0


class StaleWorker(Exception):
    """The worker loaded different code from the server's."""


def start_worker(parent_pid: int, fingerprint: str) -> None:
    """Worker-process initializer. A worker whose code differs from the
    server's (the files changed on disk between the server's start and this
    worker's) refuses to run, which the server sees as a broken pool. Then it
    leaves once the server process is gone: a pool worker holds both ends of
    its own job queue, so it never sees its end close, and would otherwise
    outlive a server that died without shutting the pool down."""
    if fingerprint != FINGERPRINT:
        raise StaleWorker("the merge worker's code differs from the server's")

    def watch():
        while True:
            time.sleep(PARENT_POLL_SECONDS)
            try:
                os.kill(parent_pid, 0)
            except ProcessLookupError:
                os._exit(0)
    threading.Thread(target=watch, daemon=True).start()


def ready() -> bool:
    return True


def merge_text(base: str, ours: str, seed: str | None, theirs: str, max_chars: int | None) -> str:
    """textdiff.rejoin_merge, for a document that has no session to merge into."""
    return textdiff.rejoin_merge(base, ours, seed, theirs, max_chars)


def merge(snapshot: bytes, client_id: int, new: str, max_chars: int | None, base: str | None = None,
          seed: str | None = None):
    """Rebuild the session document from `snapshot` as client `client_id` and
    write `new` into it as that client's edit. With a `base`, `new` is an edit
    of that text, and only its changes are written, on top of whatever else the
    session holds now (textdiff.rejoin_merge, which also takes the text the session was
    seeded from); without one, the session becomes `new`.
    Returns None if there is
    nothing to change, else (update, state, cursor): the edit as a Yjs update
    against the snapshot, the document's whole state after it, and Rodin's
    cursor as a sticky index (JSON), or None for an empty document.
    textdiff.TooLarge passes through."""
    doc = Doc(client_id=client_id)
    doc.apply_update(snapshot)
    text = doc.get("content", type=Text)
    old = str(text)
    if base is not None:
        new = textdiff.rejoin_merge(base, new, seed, old, max_chars)
    splices = textdiff.minimal_splices(old, new, max_chars)
    if not splices:
        return None
    before = doc.get_state()
    cursor = _apply(doc, text, old, splices[::-1])
    size = len(new.encode())
    position = text.sticky_index(min(cursor, size - 1)).to_json() if size else None
    return doc.get_update(before), doc.get_update(), position


def _apply(doc: Doc, text: Text, old: str, splices: list[tuple[int, int, str]]) -> int:
    """Apply ascending (at, delete, insert) splices, offsets into `old`, in
    one transaction. Returns the byte offset just after the first one's insert.

    pycrdt finds an offset by walking the document's blocks from the start,
    then scanning to it inside its block. So splices applied last to first
    each scan a long way into one big block, and splices applied first to
    last each walk every block the earlier ones made: either way the cost
    grows with the square of the splice count. They are applied first to last
    within groups of about the square root of their count, and the groups last
    to first, which keeps both short. The order also decides the order the
    tabs and the server integrate the edit in, and this one is cheap there too."""
    ranges, chars, size = [], 0, 0
    for at, delete, insert in splices:
        start = size + len(old[chars:at].encode())
        size = start + len(old[at:at + delete].encode())
        chars = at + delete
        ranges.append((start, size, insert))
    group = math.isqrt(len(ranges) - 1) + 1
    with doc.transaction():
        for first in reversed(range(0, len(ranges), group)):
            shift = 0
            for start, end, insert in ranges[first:first + group]:
                if end > start:
                    del text[start + shift:end + shift]
                if insert:
                    text.insert(start + shift, insert)
                shift += len(insert.encode()) - (end - start)
    start, _, insert = ranges[0]
    return start + len(insert.encode())
