# Writer tours for VS Code

Whoever is behind your writer walks you through a change it made. Each stop opens as the file before and after, with
its lines lit and a note on them. Reply under the note and the answer arrives in the same place.

Needs VS Code 1.100 or later (code-server too), `git`, and a writer that keeps tours.

## Install

There is nothing to build. Get the code, zip this folder into a `.vsix` and give that to VS Code:

```sh
git clone https://github.com/jeanhaley32/vessel-writer ~/src/vessel-writer
python3 ~/src/vessel-writer/clients/vscode/pack.py /tmp/writer-tour.vsix
code-server --install-extension /tmp/writer-tour.vsix     # desktop VS Code: code --install-extension ...
```

Then reload the window. After an update, do the last two again with `--force`.

Linking or copying this folder into the extensions folder by hand only works in an installation that has never had an
extension: otherwise VS Code marks the folder as removed and does not load it.

With a remote window (SSH, a container), install it on the machine that holds the files.

## Setting

`writerTour.url`, the writer's address. The default is `http://127.0.0.1:8791`. It can only be set in your user
settings, so a repository cannot point you at another writer. There is no login: the writer must be one that asks for
none from this machine.

`writerTour.width`: how many characters wide notes and messages are, 70 unless set; 0 is as wide as the editor.

`writerTour.earlier`: when a conversation gets long, the messages before the last question go into one box. `scroll` (the
default) shows it and it scrolls; `folded` keeps it to one line until it is opened. A button on it changes it for that stop.

## Use

Open the folder the tour is about. A window acts only when one of its folders is the tour's repository, and only in a
trusted workspace.

| | Keys | |
| --- | --- | --- |
| Tour: Next stop | `alt+]` | also a button above the editor |
| Tour: Previous stop | `alt+[` | also a button above the editor |
| Tour: Show this stop again | | after you have wandered off |

| Writer: Ask About These Lines in the Chat | `alt+a` | tour or no tour; also in the editor's menu |
| Writer: Take the Light Off | `escape` | after the assistant pointed at some lines |

The tour's keys and buttons are there while one is open. To reply, type under the note and press `ctrl+enter`. A reply that
could not be sent stays on its stop, with the reason and a "Send again" button, until the window is reloaded. The notes of
stops you have been to stay folded in their files until the tour ends, with what you had half typed.

The extension turns off VS Code's habit of opening the Comments panel by itself (`comments.openView`), which would cover
the note. Set it in your own settings to have it back.

## Narrow windows

When the editor is narrow, VS Code draws a comparison in one column and hides the old side. A deleted file is therefore
shown on its own. A stop about the old lines of a changed file (`"side": "before"`) has its note on the hidden side:
make the window wider, or set `"diffEditor.useInlineViewWhenSpaceIsLimited": false` to keep two columns.

## What leaves this machine

Nothing. The extension talks to the address in `writerTour.url` and nowhere else: it asks for the tour, says whether a
stop could be shown, asks for the next or previous one, and sends the replies you type. Code is sent only when you ask
about lines, and then those lines. Files are read
with `git show` and from your disk. If you set the address to another computer, those requests go there.

## Tests

`npm test`, or `node --test test/*.test.js`. No packages to install.
