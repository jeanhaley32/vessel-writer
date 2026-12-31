# VS Code in the page, and guided tours of code changes

**Code**, beside Morning, is VS Code inside the writer's page: a place to work, and where the assistant shows the owner
what it changed.

## A workspace's folder

A workspace can have a folder of code: **Code folder…** in its menu, or the button that Code shows when it has none. VS
Code then opens there, and follows when another workspace is chosen. A tour borrows the space while it is open. The
folder is one on the writer's machine (`root` in `POST /api/workspaces/{id}`), and the writer never reads what is in it.
Where VS Code runs on another machine or in a container, set `WRITER_VSCODE_ELSEWHERE=1`: every path is then the one VS
Code has, such as `/workspace`, given whole, and the writer does not look for it.
Where services run from a checkout, give a workspace a copy of its own to work in: VS Code saves as you type if
`files.autoSave` is on.

## Asking about lines, and being shown some

Select lines in VS Code and press **Alt+A** (or right-click, "Ask About These Lines in the Chat"; with nothing selected,
it is the line the cursor is on). They go above the chat's box with their file and line numbers, and the cursor goes
there for the question. Nothing is sent until the question is. At most 4000 characters of code go with one question.

The assistant can put lines in front of the owner (`code_show`): Code comes up, and VS Code opens the file and lights
them, in whatever folder it has open. As with documents, only while the owner is in the chat and has **Follow** on.
Escape in the file takes the light off.

## Tours

The assistant leads the owner through a change it made to some code: VS Code, inside the writer's page, with a strip
over it that says where they are (3 of 8, the stop's title) and has Back, Next, the list of stops and End. Each stop is
some lines of one file with a short note, and what the two of them write about it.

It is for a computer with a mouse and keyboard: in a window narrower than 900 px, or on a touch screen, there is no
button. A guest or a school instance does not have it.

## Setting it up

1. Run a VS Code that a browser can open, such as [code-server](https://github.com/coder/code-server) or
   `code serve-web`, on the machine that has the repositories.
2. Start the writer with `WRITER_VSCODE_URL` set to where the browser finds it: a whole URL
   (`http://127.0.0.1:8080`), or a path on the writer's own address (`/code/`) behind a proxy. The page opens it as
   `<url>?folder=<repo>` in a frame, so it must allow being framed by the writer, and a writer served over HTTPS needs
   an HTTPS address for it too.
3. Switch the part on: View, Features, Code (or `WRITER_FEATURES_ON=code`).
4. Install the extension in `clients/vscode` in that VS Code. Its setting `writerTour.url` is where it finds the writer,
   by default `http://127.0.0.1:8791`.

A VS Code kept for this, with folders of its own, leaves the owner's usual one alone:

```sh
code-server --auth none --bind-addr 127.0.0.1:8081 --user-data-dir ~/writer-code/data --extensions-dir ~/writer-code/ext
```

These settings (`data/User/settings.json`) make it calm and give the code the room:

```json
{
  "writerTour.url": "http://127.0.0.1:8791",
  "workbench.startupEditor": "none",
  "workbench.activityBar.location": "top",
  "workbench.secondarySideBar.defaultVisibility": "hidden",
  "chat.disableAIFeatures": true,
  "window.commandCenter": false,
  "window.autoDetectColorScheme": true,
  "security.workspace.trust.enabled": false,
  "editor.minimap.enabled": false,
  "editor.stickyScroll.enabled": false,
  "diffEditor.renderSideBySideInlineBreakpoint": 1250,
  "files.autoSave": "afterDelay"
}
```

`renderSideBySideInlineBreakpoint` puts the old and the new lines in one column until the pane is 1250 px wide.

VS Code has its own login and its own rules about who reaches it: the writer adds none, and anyone who reaches it can
run commands on that machine. Keep it where only the owner can get to it.

## Using it

**Code**, beside Morning, shows VS Code where a document shows; the address is `?code`. The document underneath stays
open, and the chat stays beside it. While a tour is open, VS Code starts out of sight soon after the page has loaded, so
that it is ready when **Code** is pressed; without one it is loaded the first time. It is kept while hidden. When a tour
of another folder starts, the frame opens that folder.

With `head` left out, the changed side is the real file: the owner can edit it on the spot, and the assistant sees what
they changed in the repository. With a `head`, both sides are read only.

The assistant starts a tour with the `code_tour` tool and then waits. **Next**, **Back** and **Stops** move through it,
from the page or from VS Code. Write on a stop in VS Code and the assistant is told, with the stop and its note, and
answers there (`code_tour_reply`). Where VS Code could not show a stop, or did not answer, a line under the strip says so.

There is one tour at a time. Another assistant cannot put its own in the place of one on which you wait for an answer, until that
is answered or the tour is ended. The writer never reads the repository: it keeps what it is told, in `<state>/tour.json`.

## The tour

```json
{
  "id": "widget-cache",
  "title": "The widget cache",
  "repo": "/home/you/projects/widgets",
  "base": "main",
  "head": null,
  "stops": [
    {"title": "Where the cache is made", "note": "New. `make_cache` keeps one entry for each widget.",
     "file": "src/cache.py", "lines": [1, 24]},
    {"title": "What it replaces", "note": "Every read went to disk here.",
     "file": "src/read.py", "lines": [10, 18], "side": "before"}
  ]
}
```

`base` is a git revision, and `head` another, or null for the files as they are now. `side` is `after` unless given. A
tour has 1 to 60 stops; titles are at most 100 characters and notes 1500, in plain text with code in backticks. As read
back it also has `at` (the stop it is on, from 1), `state` (`open` or `ended`) and each stop's `messages`.

## Routes

| Route | Whose | What it does |
|---|---|---|
| `POST /api/tour` | the assistant | puts a tour (as above). A fault is a 422 that lists every problem. The same `id` again keeps `at`, and the messages of stops with the same file and title |
| `GET /api/tour` | | `{"tour": ...}`, or `{"tour": null}` |
| `GET /api/tour/stream` | VS Code | server-sent events, `event: tour`: once on connecting, then at each change |
| `POST /api/tour/go` | page, VS Code, assistant | `{"n": 3}` or `{"to": "next"}` (or `"back"`). Waits up to 6 s for VS Code: `{"ok", "at", "shown", "why"?}`. Past an end is a 409 |
| `POST /api/tour/shown` | VS Code | `{"id", "n", "ok", "why"?}` |
| `POST /api/tour/say` | the owner | `{"n", "text", "line"?}`: kept, and sent to the assistant |
| `POST /api/tour/reply` | the assistant | `{"n", "text", "tour"?}`, with `tour` the id of the tour it answers on: a 409 when that is no longer the one that is up |
| `POST /api/tour/end` | | ends it; it can still be read |

| `POST /api/code/ask` | VS Code | `{"file", "lines", "text", "side"?}`: the lines go above the chat's box. `{"ok", "taken", "why"?}` |
| `POST /api/code/show` | the assistant | `{"file", "lines"}`, the file by its whole path: `{"ok", "shown", "reason"}`, with `shown` null where it is not known |
| `POST /api/code/shown` | VS Code | `{"id", "ok", "why"?}`, for the `event: look` it was sent on the stream |

They ask for the same login as the rest of the writer, and answer 404 while the part is off.

```sh
curl -s -X POST http://127.0.0.1:8791/api/tour -H "Content-Type: application/json" -d '{
  "id": "widget-cache", "title": "The widget cache", "repo": "/home/you/projects/widgets", "base": "HEAD~1",
  "stops": [{"title": "The cache", "note": "New.", "file": "src/cache.py", "lines": [1, 24]}]}'
curl -s -X POST http://127.0.0.1:8791/api/tour/go -H "Content-Type: application/json" -d '{"to": "next"}'
```
