# vessel-editor.bundle.mjs

Self-contained ESM bundle of the collaborative editor stack, so the app runs
fully offline (no runtime CDN/npm). Single shared instances of Yjs and the
CodeMirror packages (esbuild dedupes), which is required or Yjs/CodeMirror break.

Contents (see entry.js): CodeMirror 6 (@codemirror/view, /state, /commands,
/language, /lang-markdown), Yjs, y-codemirror.next (yCollab — real remote
cursors via awareness), y-protocols/awareness.

Languages for code files: python, go, c/c++, java, rust, javascript/typescript, json, yaml, html, css, sql, and
shell, lua, ruby, toml and Dockerfile from the legacy modes. `static/code.js` says which file uses which.

## Rebuild (build-time only; runtime stays offline)
package-lock.json pins every version. With it, entry.js and a package.json that lists the same dependencies in one folder:

    npm ci
    npx esbuild entry.js --bundle --format=esm --minify --target=es2020 \
      --outfile=vessel-editor.bundle.mjs
