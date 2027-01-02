# Running and configuring

How to run it, log in to it, and every setting it reads.

## Running it

Needs Python 3.10+, plus Go 1.25+ for the MCP adapter.

```
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
./run.sh            # http://127.0.0.1:8791
```

Everything lives under `./data` unless you say otherwise. To reach it from
other devices, put it behind a reverse proxy you control and **set a token
first** (see below). It was built to sit behind a Tailscale-only nginx; any
private network works the same way. `deploy/` has an example systemd unit and
nginx block.

## Authentication

There is one owner and one token. Auth is off until a token exists, so a
loopback-only install behaves as before. A guest instance (`WRITER_GUEST=1`)
needs a token, as a school instance does: it does not start without one, and
with none to be had it answers 503 to everyone but the peer instance on its one
route.

- Set `WRITER_TOKEN`, or write the token to `WRITER_TOKEN_FILE` (default
  `~/vessel-writer/state/token`, mode 600). The file is read on every request,
  so writing it takes effect without a restart.
- A browser logs in once on a password form, which phone password managers can
  fill. It gets an HttpOnly, SameSite=Strict cookie for 90 days. The cookie holds
  an HMAC of the token, never the token, so changing the token signs every
  device out.
- Scripts and `writer-mcp` send `Authorization: Bearer <token>`.
- `POST /api/login-link` (authorised) returns a one-time `login?code=...` path,
  valid for five minutes, for signing in a phone without typing the token.
- Loopback is not trusted. Behind a reverse proxy, every request comes from
  127.0.0.1.
- With no token, the app refuses to start on any host but loopback
  (`WRITER_HOST`, which `run.sh` passes to uvicorn).

## Which requests are answered

The writer refuses changes that another website asks your browser to make,
whether or not there is a token. Programs such as `writer-mcp` and curl are not
affected. Set `WRITER_ALLOWED_HOSTS` to the names you reach the writer by
(comma-separated, ports ignored) and requests for any other name are refused too.
IP addresses, `localhost` and the name in `WRITER_SECURE_ORIGIN` need no listing.
Include the name your scripts and a peer instance use, and a public name if there
is one. While the setting is empty every name is answered, and the log says so
once. A reverse proxy must pass on the `Host` the browser sent, port included
(nginx: `proxy_set_header Host $http_host;`), or saving is refused.

## Configuration

| Variable | Default | What it does |
|---|---|---|
| `WRITER_ROOT` | `./data/writing` | documents, blobs, index |
| `WRITER_STATE_DIR` | `./data/state` | comments, listening mode, uploads, mornings, the token file, the launcher list |
| `WRITER_AUTOSAVE_SECONDS` | `5` | how long typing may wait before the server stores an open document by itself ([storage.md](storage.md)) |
| `WRITER_KEEP_DELETED_DAYS` | `30` | how long a deleted document can be brought back before `POST /api/reap` may take it away |
| `WRITER_COMMENTS_STORE` | `files` | `both` keeps the comments in the index database as well and compares the two ([one-database.md](one-database.md)) |
| `WRITER_HOST` / `WRITER_PORT` | `127.0.0.1` / `8791` | bind address (`run.sh`) |
| `WRITER_ALLOWED_HOSTS` | empty | the names this writer answers to; empty answers any (see above) |
| `WRITER_TOKEN` / `WRITER_TOKEN_FILE` | unset / `<state>/token` | owner token; auth is off without one |
| `WRITER_OWNER_NAME` / `WRITER_ASSISTANT_NAME` | `You` / `Assistant` | what the page and the assistant's messages call each of you |
| `WRITER_PAGE` | unset | `classic` makes the earlier page what opens at `/`. Without it the current page (`static/next`) opens there, and the earlier one stays at `/classic`. Guest and school instances always get the earlier page |
| `WRITER_OPENS_IN` | unset | documents open in the rendered view; `edit` opens them in the editor instead |
| `WRITER_SECURE_ORIGIN` | unset | where this writer is served over HTTPS (`https://host`, no path); the page at `/next` moves itself there from plain HTTP, whose six connections per site two of its tabs would use up |
| `WRITER_RELAY_CHAT` | unset | base URL of a chat relay (`<base>/stream` SSE, `<base>/send` POST); unset hides the chat pane and active listening |
| `WRITER_CLIENTLOG` | `./data/client.log` | browser errors, capped at 2 MB |
| `WRITER_VSCODE_URL` | unset | where the browser finds VS Code (a whole URL, or a path on the writer's address); with it the Code part, [guided tours of code changes](code-tour.md), is offered |
| `WRITER_VSCODE_ELSEWHERE` | unset | `1` where that VS Code runs on another machine or in a container: a workspace's code folder is then taken as given, and not looked for here |
| `WRITER_ACTIONS_DIR`, `WRITER_ACTIONS_RUNNER` | unset | [action nodes](actions.md), blocks in a document that run an approved script: the folder with the scripts and the command that runs one; both are needed |
| `WRITER_ACTIONS_APPROVED`, `WRITER_ACTIONS_APPROVE_HINT` | `<state>/actions-approved.json`, the command | where the approvals are kept; how the page says one is approved |
| `WRITER_SECRETS_KEEPER` | unset | the command that keeps the secrets actions are given, on the machine that runs them ([secrets](actions.md#secrets)) |
| `WRITER_ACTIONS_APPROVE_ON_PAGE` | unset | `1`: the owner can approve one in the document, by typing a word under the script |
| `INGEST_PG_DSN` | unset | enables recall ingestion |
| `INGEST_QDRANT_URL`, `INGEST_OLLAMA_URL`, `INGEST_COLLECTION`, `INGEST_EMBED_MODEL` | loopback defaults, `vessel_writing`, `nomic-embed-text` | recall backends |
| `LISTEN_INJECT_URL`, `LISTEN_CONV_ID` | relay loopback webhook | where listening diffs and comment replies are sent |
| `LISTEN_SETTLE_S`, `LISTEN_MIN_INTERVAL_S`, `LISTEN_MAX_HOLD_S`, `LISTEN_DIFF_CAP` | `3`, `10`, `60`, `6000` | listening: the pause that ends a change, the least time between updates, how long steady typing can hold one back, and the longest diff. `PUT /api/listening {"every": 30}` sets the time between updates while running (`"ask"`: only on `POST /api/listening/send`) |
| `WRITER_GUEST` | unset | `1` makes this a guest instance, which needs a token: the guest's Access login reaches only the routes in `backend/guest.py`, comments are always the owner's, and uploads report no file path |
| `GUEST_QUOTA_MB` | `500` | guest instance: most the documents, state and uploads may hold before writes get a 507 |
| `LISTEN_MESSAGE_CAP`, `COMMENTS_TELL_INTERVAL_S` | `8000`, `10` | guest instance: characters in one listening message; seconds between comment notices to the assistant |
| `WRITER_FEATURES_ON`, `WRITER_FEATURES_OFF` | empty | comma-separated parts that start on or off until the owner chooses in View, Features (`extensions/features.py` lists them; the board is opt-in) |
| `WRITER_FEATURES_NEW` | on | `0` keeps parts a later version adds switched off until they are asked for |
| `WRITER_USAGE_FILE` | empty | a JSON file with what is left of the plan and of the session's context, shown in the bottom bar (`extensions/assistantstatus.py` says the shape); needs `ACTIVITY_ENABLED=1`. `tools/statusline_usage.py`, set as Claude Code's status line, keeps one |
| `WRITER_ASSISTANT_TMUX` | empty | the tmux session the assistant's Claude Code runs in; lets the owner change its model and effort from the bottom bar, and stop it with Escape in the chat; needs `ACTIVITY_ENABLED=1`. `session:window.pane` when it has more than one |
| `WRITER_ASSISTANT_TMUX_SOCKET` | empty | the name of the tmux server that session is on, when it is not the default one (`tmux -L name`) |
| `WRITER_MODELS_FILE` | empty | a JSON file with the models to choose from, which something of your own keeps up to date (`extensions/assistantstatus.py` says the shape); without it, a short built-in list |
| `WRITER_TICKETS` | off | `1` adds the Tickets tab and `/api/tickets` (owner only; on a guest instance also needs `WRITER_GUEST_TICKETS_DIR`; never on a school instance) |
| `WRITER_TICKETS_DIR` | unset | the beads project `bd` runs in; unset answers tickets with a 503; ignored on a guest instance |
| `WRITER_GUEST_TICKETS_WRITES_PER_MIN`, `WRITER_GUEST_TICKETS_READS_PER_MIN` | `30`, `120` | guest instance: ticket calls a minute before a 429 |
| `WRITER_GUEST_TICKETS_DIR`, `WRITER_GUEST_TICKETS_FORBID` | unset, `~/vessel-log` | guest instance: the guest's own beads project, under the parent of `WRITER_STATE_DIR`; colon-separated roots it may not equal, hold or sit inside |
| `WRITER_BD`, `TICKETS_BD_TIMEOUT_S` | `bd`, `20` | the bd binary if it is not on `PATH`; seconds one bd call may take |
| `ACTIVITY_ENABLED` | off | `1` turns on the activity rail |
| `ACTIVITY_PROJECT_DIR` | derived from `~/agent-relay` | the Claude Code project whose transcript the rail reads |
| `ACTIVITY_REDACT_EXTRA` | unset | one extra regex the rail redacts (a key file's name, say) |
| `LESSONS_PG_DSN` | unset | the lessons database; unset keeps lessons in memory only |
| `LESSONS_SHELL_ALLOW`, `LESSONS_SHELL_IDLE_S` | `kali-ctf`, `600` | containers besides `lesson-*` a shell item may open; how long a shell with no viewer lives |
| `RESOURCES_FILE` | `<state>/resources.json`, else the starter list | the launcher page's list |

The comment API's `author` field takes `jean` or `rodin`: stable role ids for
the owner and the assistant, whatever they are called.

Keep secrets such as the Postgres DSN in an environment file outside the
repository. The systemd unit used here loads `ingestion.env`, which is
gitignored.
