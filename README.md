# vessel-writer

> [!CAUTION]
> **The safety of this whole setup depends on a secure Tailscale configuration.** Run it only inside your own private Tailscale network, and never on the public internet. Anyone who gets in can read your documents and use a Claude session that has access to your machine. Read [Security](#security) before you start.

A shared desk for you and an AI model, where you lead. You set the direction and decide what stays. The model reads along, discusses a passage where it stands, suggests rewordings, and drafts beside you when you ask. You host it yourself, and your documents are stored on your own machine.

![You and the model writing in the same document at the same time](docs/images/together.gif)

What the model writes into the document is tinted, so you can tell it apart until the writer is next restarted. A proposal changes nothing until you accept it. Earlier versions are kept, up to 12 hours of editing for each document, and you can restore any of them.

It is a markdown editor that runs in your browser, and it also works without a model. You then have no chat, and nobody answering in the text. Confirmed on Linux and macOS, not tested on Windows.

## Working together

### Brainstorm, and let the model organise

Think on the page first. Write ideas down as they come, in any order, then say what they should become: a plan, a schedule, a recipe, an outline. With "sees your edits" on, the model does the organising, in the same place, and you carry on from there.

![A list of ingredients and one instruction becoming a recipe and a schedule](docs/images/organise.gif)

### Comment on a passage

Select some text and start a thread on it. The model answers there, and the conversation stays attached to those words until you resolve it.

![Commenting on a selection and getting an answer in the thread](docs/images/thread.gif)

### Accept or reject its suggestions

A proposal strikes out the old words and shows the new ones after them. Accepting it makes the change, and you can undo that.

![Accepting a proposed change](docs/images/proposal.gif)

### Write at the same time

You and the model edit the same live document. Each of its edits changes only the passage it names, so what you type elsewhere is kept. Turn on "sees your edits" and your changes are sent to it as you work. It answers in the chat when it has something useful to say.

![Changing a line and the model answering about it unasked](docs/images/listening.gif)

### Talk about the draft

The chat stays beside the page. A reply can include a diagram, or end with a question and a few answers to choose from.

![Asking a question and picking an answer](docs/images/chat.gif)

## Diagrams in the text

Write a [Mermaid](https://mermaid.js.org) or [Typst](https://typst.app) block and it is drawn in the page. The model can write them too, and a diagram from the chat goes into the document with one click.

![A Typst timeline and a Mermaid flowchart in a document](docs/images/diagrams.png)

## Draw a diagram by hand

A diagram can also be a document of its own. It opens as the picture, and you work on the picture: drag boxes, pull arrows between them, put a boundary around what belongs together, and hide or lock parts in layers. A set of ready-made pieces for system diagrams comes with it, and the key under the picture explains the ones you used.

![Dragging a box into a boundary while its arrow follows](docs/images/figure.gif)

Underneath it is plain [Typst](https://typst.app) text, so the model can draw one for you to finish by hand, and the history shows what changed. Put it in any document as a picture, or download it as one file that draws without the writer.

## The writer itself

Documents open rendered, and you can add to them right there or switch to plain markdown.

![Adding a task from the rendered page and ticking it](docs/images/add.gif)

- **Versions.** Saved as you type, with a history you can look through and restore from.
- **Private notes.** Markdown comments that stay out of the finished page.
- **Code files.** Colours and line numbers for some twenty languages.
- **Tickets.** Your [beads](https://github.com/gastownhall/beads) tracker beside the page.
- **Books.** Read a folder as a book and export it as an EPUB.
- **Panes.** Put documents, or VS Code and a document, beside each other by dragging their tabs ([how](docs/next.md#panes-beside-each-other)).
- **Several assistants.** Each with a name, a key and an inbox of its own ([how](docs/assistants.md)).
- **Action nodes.** A button in a document that runs a script you approved, in a sandbox, with its variables on the page ([how](docs/actions.md)).
- **Code tours.** The model walks you through a change it made, in VS Code inside the page ([how](docs/code-tour.md)).
- **Phone and tablet.** The same page, laid out for a small screen.

<p align="center"><img src="docs/images/phone.png" alt="Comments on a phone" width="300"></p>

## Run it

You need Python 3.10 or later.

```
git clone https://github.com/jeanhaley32/vessel-writer && cd vessel-writer
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
./run.sh
```

Then open http://127.0.0.1:8791. Your documents are kept in `./data`.

Mermaid diagrams work straight away. For Typst, run `python3 tools/typst_seed.py` once. On Linux it also needs `bubblewrap`, because figures are drawn in a sandbox.

To use it from another device, read the next section first.

## Security

**Only ever expose this through a private VPN. Never put it on the public internet.**

It gives access to sensitive things: everything you write and, once the relay is connected, a Claude session that can run commands on your machine.

It was designed for and runs inside [Tailscale](https://tailscale.com), and Tailscale is its authentication layer. The relay asks Tailscale who a message came from and answers only its owner. The writer itself has no login unless you set `WRITER_TOKEN`. That password is a second lock behind the VPN and does not replace it.

Outside that setup there is no authentication to rely on and no guarantee of security.

## Configure it

| Setting | What it does |
|---|---|
| `WRITER_TOKEN` | The password for your writer |
| `WRITER_ALLOWED_HOSTS` | The names you reach your writer by. It then answers to no other name |
| `WRITER_ROOT` | Where documents are kept |
| `WRITER_RELAY_CHAT` | The address of a chat relay, which turns on the assistant's parts |
| `WRITER_TICKETS=1` | Turns on tickets. Set `WRITER_TICKETS_DIR` to the beads project |

Every setting is in [docs/configuration.md](docs/configuration.md).

## Set it up with Claude

Claude is the only model supported today. It runs as [Claude Code](https://claude.com/claude-code) on your own machine, signed in with your own Anthropic account. What it reads from your documents is sent to Anthropic. It connects through two pieces, and you need both:

- **[agent-relay](https://github.com/jeanhaley32/agent-relay)** is how the writer reaches Claude. It carries the chat, and it tells Claude when you comment, reply or change the text. Without it Claude never hears from the page. It is a separate program. It needs Tailscale, which is how it knows a message is from you, and it needs a proxy such as nginx in front of it.
- **`writer-mcp`** is how Claude reaches the writer: reading documents, answering in threads, proposing changes and writing. It comes with this repository and needs Go 1.25 or later to build.

Anyone who can use the relay's chat has a Claude session with access to your machine. Read its [SECURITY.md](https://github.com/jeanhaley32/agent-relay/blob/main/SECURITY.md) before turning it on.

Claude can do the setup. Open Claude Code in the `vessel-writer` folder and paste this:

```
Set up vessel-writer on this machine for me. Read README.md and deploy/ first,
then work in steps and stop for my OK before anything that needs sudo or opens
a port.

1. Create the Python environment, start the writer, and check
   that http://127.0.0.1:8791 answers.
2. Register writer-mcp with Claude Code as "writer". Its source is in this
   repository, in cmd/writer-mcp, and scripts/writer-mcp-run builds and starts
   it. Pass -token-file if my token is not in ~/vessel-writer/state/token.
   Show me the command first.
3. Clone https://github.com/jeanhaley32/agent-relay and read its README.md and
   SECURITY.md. Check that Tailscale is running. Enable the "web" block in its
   config.json with my Tailscale login as tailnet_owner, and put nginx in
   front of both using deploy/nginx.conf.example.
4. Point the writer at the relay: set WRITER_RELAY_CHAT to the chat's address,
   LISTEN_CONV_ID to the same conv_id as the relay's "web" block, and a
   WRITER_TOKEN.
5. Have me send a chat message and leave a comment, and check that both reach
   Claude and that its answers come back.
6. Show me what you changed, how to start and stop everything, and what you
   could not check.

Never print a token or a password.
```

## How it is built

A FastAPI server and a browser page with no build step. Documents are edited live through Yjs and CodeMirror. Claude connects through `writer-mcp`, a small Go program.

More in [docs](docs): [every feature in detail](docs/features.md), [how documents are stored](docs/storage.md), [writer-mcp](docs/writer-mcp.md), and [working on the code](docs/development.md).

## License

MIT, see [LICENSE](LICENSE). Bundled libraries keep their own licenses, listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
