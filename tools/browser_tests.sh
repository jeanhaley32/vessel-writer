#!/bin/sh
# Runs the browser tests (tests/*.test.mjs that take a playwright-core folder and a Chromium), one line each.
#   tools/browser_tests.sh [name ...]      e.g. tools/browser_tests.sh chat_markdown board_embed
# PLAYWRIGHT_CORE and CHROMIUM say where the two are; UVICORN is the app's own.
cd "$(dirname "$0")/.." || exit 1
: "${PLAYWRIGHT_CORE:=$HOME/.local/lib/playwright-mcp/node_modules/playwright-core}"
: "${CHROMIUM:=$(ls -d "$HOME"/.cache/ms-playwright/chromium-*/*/chrome 2>/dev/null | tail -1)}"
[ -d "$PLAYWRIGHT_CORE" ] && [ -x "$CHROMIUM" ] || { echo "set PLAYWRIGHT_CORE and CHROMIUM" >&2; exit 2; }
[ $# -gt 0 ] || set -- $(grep -l 'process.argv' tests/*.test.mjs | sed 's|tests/||; s|\.test\.mjs$||')
export WRITER_PAGE="${WRITER_PAGE:-classic}"      # the earlier page's tests open "/"; the current page's open "/next"
export WRITER_OPENS_IN="${WRITER_OPENS_IN:-edit}"      # the tests type into the editor; next_opens tests the default
failed=0
for name; do
  if out=$(timeout 900 node "tests/$name.test.mjs" "$PLAYWRIGHT_CORE" "$CHROMIUM" 2>&1); then echo "ok    $name"
  else failed=1; echo "FAIL  $name"; echo "$out" | grep -vE '^ *(ok|at) ' | tail -8 | sed 's/^/      /'; fi
done
exit $failed
