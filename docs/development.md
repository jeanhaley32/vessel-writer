# Working on the code

See also [next.md](next.md) for how the page is put together, and [readme-template.md](readme-template.md) for what may go in the README.

```
.venv/bin/python -m unittest discover -s tests   # storage + auth (auth starts a real server)
tools/browser_tests.sh                          # the browser tests (needs playwright-core and a Chromium)
go test ./cmd/writer-mcp/
python3 tools/smoke_writer_mcp.py <doc-path>     # MCP end to end against a running writer
```

The browser suites, which drive real Chromium through every feature, live
outside this repository with the author's test harness.
