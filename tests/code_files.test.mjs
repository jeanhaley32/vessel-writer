// Browser test of code files: the language follows the name, markdown stays as it was, the reading view shows the
// file as text whatever is in it, and names keep their endings.
//   node tests/code_files.test.mjs <playwright-core dir> <chromium>      SHOT_DIR also writes screenshots there.
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import fs from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [pwDir, chromiumPath] = process.argv.slice(2);
const { chromium } = createRequire(pwDir + "/")("playwright-core");
const REPO = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const UVICORN = process.env.UVICORN || path.join(REPO, ".venv/bin/uvicorn"), SHOTS = process.env.SHOT_DIR;
const failures = [];
let checks = 0;
const same = (what, got, want) => { checks++; if (JSON.stringify(got) !== JSON.stringify(want)) failures.push({ what, got, want }); };

const port = await new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const root = fs.mkdtempSync(path.join(tmpdir(), "code-files-")), base = `http://127.0.0.1:${port}/`;
const app = spawn(UVICORN, ["app:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning"], {
  cwd: REPO, stdio: "ignore",
  env: { ...process.env, WRITER_ROOT: root + "/docs", WRITER_STATE_DIR: root + "/state", WRITER_CLIENTLOG: root + "/c.log", WRITER_UI: process.env.WRITER_UI || "wren", LISTEN_INJECT_URL: "http://127.0.0.1:9/" },
});
const FILES = {
  "code/hello.py": 'import json\n\n\nclass Greeter:\n    """Says hello."""\n\n    def greet(self, name: str) -> str:\n        # a comment\n        return f"hello {name}" * 2\n',
  "code/main.go": 'package main\n\n// add adds.\nfunc add(a, b int) int {\n\treturn a + b\n}\n',
  "code/x.c": '#include <stdio.h>\n\nint main(void) {\n    /* say it */\n    return 0;\n}\n',
  "code/run": '#!/usr/bin/env bash\nfor f in *.txt; do\n  echo "file: $f"   # each one\ndone\n',
  "code/evil.html": "<script>window.pwned = 1</script>\n<img src=x onerror=\"window.pwned = 1\">\n",
  "notes/a.md": "# A heading\n\nSome *text* and `code`.\n",
};
let browser;
try {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(base + "api/tree")).ok) break; } catch {} await new Promise((ok) => setTimeout(ok, 250)); }
  for (const [p, content] of Object.entries(FILES)) {
    await fetch(base + "api/doc", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: p, content }) });
  }
  browser = await chromium.launch({ executablePath: chromiumPath });
  const page = await browser.newPage({ viewport: { width: 1180, height: 820 } }), errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(base, { waitUntil: "load" });
  await page.waitForFunction(() => window.vesselWriter);
  const open = async (p) => {
    await page.evaluate((x) => window.vesselWriter.openDoc(x), p);
    await page.waitForFunction((x) => window.vesselWriter.currentPath() === x && document.querySelector("#editor .cm-content"), p);
    await page.waitForTimeout(150);
  };
  const state = () => page.evaluate(() => ({
    language: document.querySelector("#editor .cm-content").dataset.language || "markdown",
    numbers: !!document.querySelector("#editor .cm-lineNumbers"),
    mono: /mono/i.test(getComputedStyle(document.querySelector("#editor .cm-scroller")).fontFamily),
    wraps: document.querySelector("#editor .cm-content").classList.contains("cm-lineWrapping"),
    kinds: [...new Set([...document.querySelectorAll("#editor .cm-line [class*=tok-]")].map((n) => n.className))].sort(),
  }));
  for (const [p, language, kinds] of [["code/hello.py", "python", ["tok-comment", "tok-keyword", "tok-string"]], ["code/main.go", "go", ["tok-comment", "tok-keyword", "tok-type"]],
    ["code/x.c", "cpp", ["tok-comment", "tok-keyword"]], ["code/run", "shell", ["tok-comment", "tok-keyword", "tok-string"]]]) {
    await open(p);
    const s = await state();
    same(p, { ...s, kinds: kinds.filter((k) => s.kinds.includes(k)) }, { language, numbers: true, mono: true, wraps: false, kinds });
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${language}.png` });
  }
  await open("notes/a.md");
  const md = await state();
  same("markdown is as it was", { ...md, mono: null }, { language: "markdown", numbers: false, mono: null, wraps: true, kinds: [] });
  same("with its heading", await page.locator("#editor .cm-md-h1").count(), process.env.WRITER_UI === "classic" ? 0 : 1);

  // typing: an indent after a colon, a tab in Go
  await open("code/hello.py");
  await page.evaluate(() => document.querySelector("#editor .cm-content").focus());
  await page.keyboard.press("Control+End");
  await page.keyboard.type("\ndef f():\nreturn 1");
  same("a new line after def is indented", (await page.evaluate(() => window.vesselWriter.getContent())).endsWith("def f():\n    return 1"), true);

  // the reading view
  const read = async (p) => {
    await open(p);
    await page.evaluate(() => document.querySelector("#view-btn").click());
    await page.waitForTimeout(150);
    const got = await page.evaluate(() => ({ text: document.querySelector("#preview .code-file")?.textContent, coloured: !!document.querySelector("#preview .code-file [class*=tok-]"), pwned: window.pwned ?? null }));
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/read-${path.basename(p)}.png` });
    await page.evaluate(() => document.querySelector("#view-btn").click());
    return got;
  };
  same("reading Go", await read("code/main.go"), { text: FILES["code/main.go"], coloured: true, pwned: null });
  same("reading HTML shows it and runs none of it", await read("code/evil.html"), { text: FILES["code/evil.html"], coloured: true, pwned: null });

  same("names", await page.evaluate(async () => {
    const { documentName, codeLanguage } = await import(document.querySelector("script[src*='app.js']").src.replace(/app\.js.*/, "code.js?v=" + performance.getEntriesByType("resource").find((r) => r.name.includes("/code.js")).name.split("v=")[1]));
    return [["plan", "tool.py", "a.md", "v1.2 notes", "Makefile", "x.sh"].map(documentName), codeLanguage("a.unknown", "#!/bin/sh"), codeLanguage("b", "plain words")];
  }), [["plan.md", "tool.py", "a.md", "v1.2 notes.md", "Makefile", "x.sh"], null, null]);
  same("no errors on the page", errors, []);
} finally {
  await browser?.close();
  app.kill();
  fs.rmSync(root, { recursive: true, force: true });
}
for (const f of failures) console.log("FAIL", JSON.stringify(f));
console.log(`${checks - failures.length} of ${checks} ok`);
process.exit(failures.length ? 1 : 0);
