"""Durable memory for lessons: every interaction, in its own Postgres database.

Nothing here runs on a request path. Requests hand records to `enqueue`, which
is a non-blocking put; one writer thread drains the queue in order and writes
consecutive events in a single statement. Order matters because an event names
its session, so the session row has to land first, and a single ordered writer
guarantees that without a lock.

When Postgres is unreachable the writer keeps the batch it holds and retries
with a capped backoff, so a short outage loses nothing. If the queue itself
fills during a long one, records go to a spool file under the state directory
instead of being dropped, and the writer replays the spool once a write
succeeds again. Inserts are idempotent (session upserts, events keyed by
session and seq), so a replay that overlaps what already landed is harmless.

A second thread embeds events with text in batches, oldest first, through the
same local Ollama model the rest of the box uses, so past lessons can be
recalled by meaning. It is woken by new events and otherwise sleeps.

Config: LESSONS_PG_DSN (unset turns persistence off, and the feature still
works for the life of the process), INGEST_OLLAMA_URL, INGEST_EMBED_MODEL.
"""
from __future__ import annotations

import json
import logging
import os
import queue
import threading
import time
import urllib.request

import siteconfig

log = logging.getLogger("vessel-writer.lessonstore")

DSN = os.environ.get("LESSONS_PG_DSN", "")
OLLAMA = os.environ.get("INGEST_OLLAMA_URL", "http://localhost:11434").rstrip("/")
EMBED_MODEL = os.environ.get("INGEST_EMBED_MODEL", "nomic-embed-text")
EMBED_DIM = 768
EMBED_BATCH = 32
EMBED_CHARS = 2000
QUEUE_CAP = 20000
BATCH_CAP = 500
SPOOL = siteconfig.STATE_DIR / "lessons-spool.jsonl"

# Kinds whose text is worth recalling by meaning. Panel changes carry data, not prose.
EMBED_KINDS = ("input", "ooc_in", "narration", "ooc", "shell", "action", "summary")

SCHEMA = f"""
create extension if not exists vector;
create table if not exists characters (
  id bigserial primary key,
  name text not null unique,
  sheet jsonb not null default '{{}}',
  updated_at timestamptz not null default now());
create table if not exists sessions (
  id text primary key,
  character text not null,
  title text not null,
  world text not null default '',
  topic text not null default '',
  objective text not null default '',
  status text not null default 'active',
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  summary text not null default '',
  layout jsonb not null default '{{}}');
create table if not exists events (
  id bigserial primary key,
  session_id text not null references sessions(id) on delete cascade,
  seq integer not null,
  ts timestamptz not null,
  kind text not null,
  actor text not null,
  body text not null default '',
  data jsonb,
  embedding vector({EMBED_DIM}),
  unique (session_id, seq));
create table if not exists skills (
  character text not null,
  name text not null,
  level integer not null default 1,
  note text not null default '',
  session_id text references sessions(id) on delete set null,
  earned_at timestamptz not null default now(),
  primary key (character, name));
create index if not exists events_to_embed on events (id)
  where embedding is null and body <> '';
create index if not exists events_by_meaning on events
  using hnsw (embedding vector_cosine_ops);
create index if not exists sessions_by_start on sessions (started_at desc);
"""

_q: queue.Queue = queue.Queue(maxsize=QUEUE_CAP)
_embed_wake = threading.Event()
_spool_lock = threading.Lock()
_ready = threading.Event()
_started = False


def enabled() -> bool:
    return bool(DSN)


def _connect():
    import psycopg
    return psycopg.connect(DSN, connect_timeout=5, autocommit=False)


def enqueue(op: str, record: dict) -> None:
    """Hand a record to the writer. Never blocks and never raises."""
    if not DSN:
        return
    try:
        _q.put_nowait((op, record))
    except queue.Full:
        _spill([(op, record)])


def _spill(items) -> None:
    try:
        with _spool_lock, open(SPOOL, "a") as f:
            for op, record in items:
                f.write(json.dumps({"op": op, "record": record}, default=str) + "\n")
    except OSError:
        log.exception("lessons: spool write failed, %d records lost", len(items))


def _take_spool() -> list:
    with _spool_lock:
        try:
            lines = SPOOL.read_text().splitlines()
        except FileNotFoundError:
            return []
        SPOOL.unlink(missing_ok=True)
    out = []
    for line in lines:
        try:
            item = json.loads(line)
            out.append((item["op"], item["record"]))
        except (ValueError, KeyError):
            log.warning("lessons: unreadable spool line dropped")
    return out


def _jsonb(value):
    from psycopg.types.json import Jsonb
    return None if value is None else Jsonb(value)


_UPSERT_SESSION = """
insert into sessions (id, character, title, world, topic, objective, status, started_at,
                      ended_at, summary, layout)
values (%(id)s, %(character)s, %(title)s, %(world)s, %(topic)s, %(objective)s, %(status)s,
        %(started_at)s, %(ended_at)s, %(summary)s, %(layout)s)
on conflict (id) do update set
  title = excluded.title, world = excluded.world, topic = excluded.topic,
  objective = excluded.objective, status = excluded.status, ended_at = excluded.ended_at,
  summary = excluded.summary, layout = excluded.layout"""

_INSERT_EVENT = """
insert into events (session_id, seq, ts, kind, actor, body, data)
values (%(session_id)s, %(seq)s, %(ts)s, %(kind)s, %(actor)s, %(body)s, %(data)s)
on conflict (session_id, seq) do nothing"""

_UPSERT_SHEET = """
insert into characters (name, sheet, updated_at) values (%(name)s, %(sheet)s, now())
on conflict (name) do update set sheet = excluded.sheet, updated_at = now()"""

_UPSERT_SKILL = """
insert into skills (character, name, level, note, session_id)
values (%(character)s, %(name)s, %(level)s, %(note)s, %(session_id)s)
on conflict (character, name) do update set
  level = greatest(skills.level, excluded.level), note = excluded.note,
  session_id = excluded.session_id, earned_at = now()"""


def _write(conn, batch) -> None:
    """Write a batch in order, grouping runs of events into one executemany."""
    with conn.cursor() as cur:
        run: list[dict] = []
        for op, rec in batch + [(None, None)]:
            if op == "event":
                run.append({**rec, "data": _jsonb(rec.get("data"))})
                continue
            if run:
                cur.executemany(_INSERT_EVENT, run)
                run = []
            if op == "session":
                cur.execute(_UPSERT_SESSION, {**rec, "layout": _jsonb(rec.get("layout") or {})})
            elif op == "sheet":
                cur.execute(_UPSERT_SHEET, {**rec, "sheet": _jsonb(rec["sheet"])})
            elif op == "skill":
                cur.execute(_UPSERT_SKILL, rec)
    conn.commit()


def _writer() -> None:
    conn = None
    backoff = 1.0
    pending = _take_spool()
    while True:
        if not pending:
            pending.append(_q.get())
        while len(pending) < BATCH_CAP:
            try:
                pending.append(_q.get_nowait())
            except queue.Empty:
                break
        try:
            if conn is None or conn.closed:
                conn = _connect()
            _write(conn, pending)
        except Exception as exc:
            log.warning("lessons: write of %d records failed, retrying in %.0fs (%s)",
                        len(pending), backoff, exc)
            try:
                if conn is not None:
                    conn.close()
            except Exception:
                pass
            conn = None
            time.sleep(backoff)
            backoff = min(backoff * 2, 30.0)
            continue
        if any(op == "event" for op, _ in pending):
            _embed_wake.set()
        pending = _take_spool() if backoff > 1.0 else []
        backoff = 1.0


def _embed(texts: list[str]) -> list[list[float]]:
    payload = json.dumps({"model": EMBED_MODEL, "input": texts}).encode()
    req = urllib.request.Request(f"{OLLAMA}/api/embed", data=payload,
                                 headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=120) as resp:
        return json.loads(resp.read())["embeddings"]


def _vec(v: list[float]) -> str:
    return "[" + ",".join(f"{x:.6f}" for x in v) + "]"


def _embedder() -> None:
    while True:
        _embed_wake.wait(timeout=300)
        _embed_wake.clear()
        try:
            with _connect() as conn:
                while True:
                    rows = conn.execute(
                        "select id, body from events where embedding is null and body <> '' "
                        "and kind = any(%s) order by id limit %s",
                        (list(EMBED_KINDS), EMBED_BATCH)).fetchall()
                    if not rows:
                        break
                    vecs = _embed([body[:EMBED_CHARS] for _, body in rows])
                    with conn.cursor() as cur:
                        cur.executemany("update events set embedding = %s::vector where id = %s",
                                        [(_vec(v), i) for (i, _), v in zip(rows, vecs)])
                    conn.commit()
        except Exception as exc:
            log.warning("lessons: embedding pass failed (%s)", exc)
            time.sleep(30)
            _embed_wake.set()


def _migrate() -> None:
    while True:
        try:
            with _connect() as conn:
                conn.execute(SCHEMA)
                conn.commit()
            _ready.set()
            return
        except Exception as exc:
            log.warning("lessons: schema not ready, retrying in 30s (%s)", exc)
            time.sleep(30)


def wait_ready(timeout: float) -> bool:
    return _ready.wait(timeout)


def start() -> None:
    """Start the writer and embedder once. The schema is applied first, on the
    writer's own thread, so a slow database never delays the app's startup."""
    global _started
    if _started or not DSN:
        return
    _started = True

    def run():
        _migrate()
        threading.Thread(target=_embedder, name="lessons-embed", daemon=True).start()
        _embed_wake.set()
        _writer()

    threading.Thread(target=run, name="lessons-store", daemon=True).start()


# --- reads: rare (opening a page, recall), so a short connection each ---

def _read(sql: str, params=()) -> list:
    if not DSN or not _ready.is_set():
        return []
    with _connect() as conn:
        return conn.execute(sql, params).fetchall()


def active_session() -> dict | None:
    rows = _read("select id, character, title, world, topic, objective, started_at, layout "
                 "from sessions where status = 'active' order by started_at desc limit 1")
    if not rows:
        return None
    sid, character, title, world, topic, objective, started, layout = rows[0]
    events = _read("select seq, ts, kind, actor, body, data from events where session_id = %s "
                   "order by seq desc limit 300", (sid,))
    last = _read("select coalesce(max(seq), 0) from events where session_id = %s", (sid,))
    return {"id": sid, "character": character, "title": title, "world": world, "topic": topic,
            "objective": objective, "started_at": started.isoformat(), "layout": layout or {},
            "seq": last[0][0] if last else 0,
            "events": [_event_row(r) for r in reversed(events)]}


def _event_row(r) -> dict:
    seq, ts, kind, actor, body, data = r
    return {"seq": seq, "ts": ts.isoformat(), "kind": kind, "actor": actor, "body": body, "data": data}


def events_before(session_id: str, before: int, limit: int) -> list[dict]:
    rows = _read("select seq, ts, kind, actor, body, data from events where session_id = %s "
                 "and seq < %s order by seq desc limit %s", (session_id, before, limit))
    return [_event_row(r) for r in reversed(rows)]


def sessions(limit: int = 30) -> list[dict]:
    rows = _read("select id, title, world, topic, status, started_at, ended_at, summary "
                 "from sessions order by started_at desc limit %s", (limit,))
    return [{"id": r[0], "title": r[1], "world": r[2], "topic": r[3], "status": r[4],
             "started_at": r[5].isoformat(), "ended_at": r[6].isoformat() if r[6] else None,
             "summary": r[7]} for r in rows]


def sheet(character: str) -> dict:
    rows = _read("select sheet from characters where name = %s", (character,))
    skills = _read("select name, level, note, earned_at from skills where character = %s "
                   "order by earned_at", (character,))
    return {"sheet": rows[0][0] if rows else {},
            "skills": [{"name": s[0], "level": s[1], "note": s[2], "earned_at": s[3].isoformat()}
                       for s in skills]}


def recall(text: str, limit: int, session_id: str | None = None) -> list[dict]:
    if not DSN or not _ready.is_set():
        return []
    vec = _vec(_embed([text[:EMBED_CHARS]])[0])
    where, params = "e.embedding is not null", [vec]
    if session_id:
        where += " and e.session_id = %s"
        params.append(session_id)
    params.append(limit)
    rows = _read(
        "select e.session_id, s.title, e.seq, e.ts, e.kind, e.actor, e.body, "
        "e.embedding <=> %s::vector as distance from events e join sessions s on s.id = e.session_id "
        f"where {where} order by distance limit %s", params)
    return [{"session": r[0], "title": r[1], "seq": r[2], "ts": r[3].isoformat(), "kind": r[4],
             "actor": r[5], "text": r[6][:600], "distance": round(float(r[7]), 4)} for r in rows]
