#!/usr/bin/env python3
"""Measure anchored edits (POST /api/doc/edit) into a live session on a running writer.

  edit_bench.py [--base http://127.0.0.1:8791] [--size 1500000] [--ops 100] [--runs 3]

Writes a generated document to a scratch path, opens a live session on it, sends one request
of `ops` replace edits that quote scattered sentences, and probes GET /api/tree every 20 ms
while it runs. Reports the edit time, the slowest concurrent GET, and whether the live and
stored text both equal the intended text. Compare perf_bench.py's whole-document writes.
"""
import argparse, json, random, statistics, sys, threading, time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tests"))
from corpus import document  # noqa: E402
from perf_bench import request  # noqa: E402


def run_one(base, path, old, ops, new):
    request(base, "PUT", "/api/doc", {"path": path, "content": old})
    request(base, "GET", f"/api/doc?path={path}&collab=1")
    waits, done = [], threading.Event()

    def probe():
        while not done.is_set():
            waits.append(request(base, "GET", "/api/tree")[1])
            time.sleep(0.02)

    t = threading.Thread(target=probe)
    t.start()
    status, edit_s, body = request(base, "POST", "/api/doc/edit", {"path": path, "ops": ops})
    done.set()
    t.join()
    results = json.loads(body)["results"]
    live = json.loads(request(base, "GET", f"/api/doc?path={path}&collab=1")[2])["content"]
    stored = json.loads(request(base, "GET", f"/api/doc?path={path}")[2])["content"]
    misses = [r for r in results if r["status"] != "applied"]
    if misses:
        print("not applied:", misses[:5], file=sys.stderr)
    exact = live == new and stored == new and all(r["status"] == "applied" for r in results)
    return status, edit_s, max(waits) if waits else 0.0, len(waits), exact


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--base", default="http://127.0.0.1:8791")
    ap.add_argument("--size", type=int, default=1_500_000)
    ap.add_argument("--ops", type=int, default=100)
    ap.add_argument("--runs", type=int, default=3)
    a = ap.parse_args()
    old = document(a.size)
    lines = [l for l in old.split("\n") if l and old.count(l) == 1]
    picked = random.Random(1).sample(lines, a.ops)
    ops = [{"op": "replace", "anchor": l, "text": l + " (revised)"} for l in picked]
    new = old
    for l in picked:
        new = new.replace(l, l + " (revised)", 1)
    results = []
    for i in range(a.runs):
        path = f"scratch/edit-bench-{i}.md"
        try:
            results.append(run_one(a.base, path, old, ops, new))
        finally:
            request(a.base, "POST", "/api/delete", {"path": path})
    print(f"{a.size // 1000}KB, {a.ops} replace edits: edit {statistics.median(r[1] for r in results):.2f} s (median), "
          f"worst concurrent GET {max(r[2] for r in results):.3f} s, "
          f"{sum(r[3] for r in results) // a.runs} probes, exact {'yes' if all(r[0] == 200 and r[4] for r in results) else 'NO'}")


if __name__ == "__main__":
    main()
