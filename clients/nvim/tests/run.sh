#!/bin/sh
# Runs the plugin in a real Neovim against a real writer on a spare port.  tests/run.sh
# UVICORN is the writer's own uvicorn; PYTHON runs the stand-in chat relay.
here=$(cd "$(dirname "$0")" && pwd); repo=$(cd "$here/../../.." && pwd)
: "${UVICORN:=$repo/.venv/bin/uvicorn}" "${PYTHON:=python3}" "${PORT:=8871}"
work=$(mktemp -d); relay=$((PORT + 1)); locked=$((PORT + 2))
trap 'kill $pids 2>/dev/null; rm -rf "$work"' EXIT INT TERM
serve() { # port, dir, extra settings
  port=$1; dir=$2; shift 2; mkdir -p "$dir/docs" "$dir/state"
  (cd "$repo" && exec env WRITER_ROOT="$dir/docs" WRITER_STATE_DIR="$dir/state" WRITER_CLIENTLOG="$dir/client.log" \
    WRITER_RELAY_CHAT="http://127.0.0.1:$relay" LISTEN_INJECT_URL=http://127.0.0.1:9/ "$@" \
    "$UVICORN" app:app --app-dir backend --host 127.0.0.1 --port "$port" --log-level warning) >"$dir.log" 2>&1 &
  pids="$pids $!"
}
serve "$PORT" "$work/open"
serve "$locked" "$work/locked" WRITER_TOKEN=open-sesame
"$PYTHON" "$here/relay.py" "$relay" 2>/dev/null & pids="$pids $!"
i=0
until curl -sf "http://127.0.0.1:$PORT/api/tree" >/dev/null && curl -s "http://127.0.0.1:$locked/" >/dev/null; do
  i=$((i + 1)); [ $i -lt 60 ] || { cat "$work"/*.log; exit 1; }; sleep 0.5
done
export XDG_STATE_HOME="$work/xdg" XDG_DATA_HOME="$work/data" XDG_CONFIG_HOME="$work/config"
WORK="$work" PLUGIN="$here/.." WRITER="http://127.0.0.1:$PORT" LOCKED="http://127.0.0.1:$locked" \
  nvim --clean --headless -l "$here/spec.lua"
