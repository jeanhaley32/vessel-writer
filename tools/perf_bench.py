#!/usr/bin/env python3
"""Measure how a running writer handles whole-document writes into live sessions.

  perf_bench.py [--base http://127.0.0.1:8791] [--sizes 50000,300000,1500000] [--runs 3]

Each scenario writes a generated document to a scratch path, opens a live session on it,
sends one external whole-document PUT, and probes GET /api/tree every 20 ms while it runs.
It reports the PUT time, the slowest concurrent GET, how many probes were served, and
whether the live and stored text both equal the intended text. Scratch documents are
deleted afterwards (a normal delete; nothing is reaped).
"""
import argparse, json, random, statistics, sys, threading, time, urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tests"))
from corpus import document, sentence  # noqa: E402


def request(base, method, path, body=None, timeout=300):
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(base + path, data=data, method=method,
                                 headers={"Content-Type": "application/json"})
    t0 = time.perf_counter()
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.status, time.perf_counter() - t0, resp.read()


def scenarios(old, rnd):
    lines = old.split("\n")
    yield "one-word edit", old.replace(" the ", " THE ", 1)
    yield "case sweep", old.replace(" a ", " A ")
    yield "append to every line", "\n".join(l + " ok" if l else l for l in lines)
    yield "rewrite 10% of lines", "\n".join(sentence(rnd, 30) if l and rnd.random() < 0.1 else l for l in lines)
    yield "rewrite 30% of lines", "\n".join(sentence(rnd, 30) if l and rnd.random() < 0.3 else l for l in lines)


def run_one(base, path, old, new):
    request(base, "PUT", "/api/doc", {"path": path, "content": old})
    request(base, "GET", f"/api/doc?path={path}&collab=1")
    waits, done = [], threading.Event()

    def probe():
        while not done.is_set():
            waits.append(request(base, "GET", "/api/tree")[1])
            time.sleep(0.02)

    t = threading.Thread(target=probe)
    t.start()
    status, put_s, _ = request(base, "PUT", "/api/doc", {"path": path, "content": new, "external": True})
    done.set()
    t.join()
    live = json.loads(request(base, "GET", f"/api/doc?path={path}&collab=1")[2])["content"]
    stored = json.loads(request(base, "GET", f"/api/doc?path={path}")[2])["content"]
    return status, put_s, max(waits) if waits else 0.0, len(waits), live == new and stored == new


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--base", default="http://127.0.0.1:8791")
    ap.add_argument("--sizes", default="50000,300000,1500000")
    ap.add_argument("--runs", type=int, default=3)
    a = ap.parse_args()
    print(f"{'size':>8}  {'scenario':<22} {'PUT s (median)':>14} {'worst GET s':>12} {'probes':>7}  exact")
    for size in (int(s) for s in a.sizes.split(",")):
        old = document(size)
        for name, new in scenarios(old, random.Random(size)):
            results = []
            for i in range(a.runs):
                path = f"scratch/perf-bench-{size}-{i}.md"
                try:
                    results.append(run_one(a.base, path, old, new))
                finally:
                    request(a.base, "POST", "/api/delete", {"path": path})
            ok = all(r[0] == 200 and r[4] for r in results)
            print(f"{size // 1000:>6}KB  {name:<22} {statistics.median(r[1] for r in results):>14.2f} "
                  f"{max(r[2] for r in results):>12.3f} {sum(r[3] for r in results) // a.runs:>7}  "
                  f"{'yes' if ok else 'NO'}", flush=True)


if __name__ == "__main__":
    main()
