# Third-party notices

The browser code under `static/vendor/` bundles the following libraries,
minified. Each is distributed under the MIT License, reproduced once below;
the copyright lines are theirs.

| Library | Version | Copyright | Where |
|---|---|---|---|
| [marked](https://github.com/markedjs/marked) | 12.0.2 | Copyright (c) 2018+, MarkedJS; Copyright (c) 2011-2018, Christopher Jeffrey | `static/vendor/marked/` |
| [mermaid](https://github.com/mermaid-js/mermaid) | 11.4.1 (bundles dagre-d3-es, d3 and others, all permissively licensed) | Copyright (c) 2014-2024 Knut Sveidqvist | `static/vendor/mermaid/` |
| [CodeMirror 6](https://github.com/codemirror/dev) (`@codemirror/*`, `@lezer/*`) | 6.x | Copyright (C) 2018-2021 by Marijn Haverbeke and others | `static/vendor/editor/` |
| [Yjs](https://github.com/yjs/yjs) and [lib0](https://github.com/dmonad/lib0) | 13.x | Copyright (c) 2014 Kevin Jahns | `static/vendor/editor/` |
| [y-codemirror.next](https://github.com/yjs/y-codemirror.next) | latest at build | Copyright (c) 2021 Kevin Jahns | `static/vendor/editor/` |
| [y-protocols](https://github.com/yjs/y-protocols) | latest at build | Copyright (c) 2019 Kevin Jahns | `static/vendor/editor/` |
| [xterm.js](https://github.com/xtermjs/xterm.js) and `@xterm/addon-fit` | 5.5.0 / 0.10.0 | Copyright (c) 2017-2019, The xterm.js authors; Copyright (c) 2014-2016, SourceLair Private Company; Copyright (c) 2012-2013, Christopher Jeffrey | `static/vendor/xterm/` |
| [EB Garamond](https://github.com/octaviopardo/EBGaramond12) (via @fontsource/eb-garamond 5.1.0) | 1.0 | Copyright 2017 The EB Garamond Project Authors; SIL Open Font License 1.1 (`OFL-EB-Garamond.txt`) | `static/vendor/fonts/` |

[ui-sdk](https://github.com/vercel-labs/ui) (`@ui-sdk/web` 0.1.0-beta.26, its `browser` folder unchanged) is under the Apache
License 2.0, included as `static/vendor/ui-sdk/LICENSE`, and is used by the page at `/next` only.

The retro themes' faces are self-hosted in `static/vendor/fonts/`, each with its licence beside it. They are not MIT:

| Font | Copyright and licence | Source | Where |
|---|---|---|---|
| VT323 (converted from TTF to WOFF2) | Copyright 2011 The VT323 Project Authors; SIL Open Font License 1.1 | [fonts.google.com/specimen/VT323](https://fonts.google.com/specimen/VT323) (file already vendored in this repo) | `vt323/` |
| IBM 3270 v3.0.1 (subset to Latin, punctuation, arrows and box drawing; WOFF2) | Copyright 2011-2022 Ricardo Banffy and the 3270font authors; BSD 3-Clause (`LICENSE.txt`) | [github.com/rbanffy/3270font](https://github.com/rbanffy/3270font/releases/tag/v3.0.1) | `ibm-3270/` |
| WebPlus IBM VGA 8x16 and WebPlus IBM EGA 8x14 (unmodified .woff) | (c) 2016-2020 VileR, Ultimate Oldschool PC Font Pack v2.2; Creative Commons Attribution-ShareAlike 4.0 (`LICENSE-CC-BY-SA-4.0.txt`). The licence covers the font files; pages set in them are not adaptations. | [int10h.org/oldschool-pc-fonts](https://int10h.org/oldschool-pc-fonts/) | `int10h-oldschool/` |
| ChicagoFLF v2.0 (converted from TTF to WOFF2) | Robin Casady, who put it in the public domain (`PUBLIC-DOMAIN-NOTICE.txt`) | [github.com/css-pkg/chicago.css](https://github.com/css-pkg/chicago.css) | `chicago-flf/` |

`static/vendor/editor/BUILD.md` records how the editor bundle is rebuilt.

The Go MCP adapter depends on
[modelcontextprotocol/go-sdk](https://github.com/modelcontextprotocol/go-sdk)
(MIT) and its dependencies, fetched by the Go toolchain rather than vendored;
see `go.mod`. The Python backend's dependencies are in `requirements.txt` and
are installed, not vendored.

The ```` ```typst ```` figures run programs that are fetched, not vendored, by `tools/typst_seed.py` into
`~/.local/share/vessel-writer/typst`, each pinned by sha256 in `backend/extensions/typst/typst.lock`. They are
used unmodified, as separate programs and packages the writer calls:

| Program or package | Version | Licence |
|---|---|---|
| [Typst](https://github.com/typst/typst) (the compiler, with its embedded Libertinus Serif, New Computer Modern and DejaVu Sans Mono) | 0.15.1 | Apache-2.0 (fonts: SIL Open Font License 1.1, Bitstream Vera) |
| [fletcher](https://typst.app/universe/package/fletcher) | 0.6.0 | MIT |
| [chronos](https://typst.app/universe/package/chronos) | 0.3.0 | Apache-2.0 |
| [CeTZ](https://typst.app/universe/package/cetz) | 0.5.3 and 0.4.2 (chronos's) | LGPL-3.0-or-later |
| [oxifmt](https://typst.app/universe/package/oxifmt) | 1.0.0 | MIT OR Apache-2.0 |

`bubblewrap` (LGPL-2.0-or-later) on Linux and `sandbox-exec` on macOS are the system's own, used as commands.

## MIT License

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
