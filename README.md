# vessel-writer

A shared desk for you and an AI model, where you lead. You set the direction and decide what stays. The model reads along, discusses a passage where it stands, suggests rewordings, and drafts beside you when you ask. You host it yourself, and your documents are stored on your own machine.

![You and the model writing in the same document at the same time](docs/images/together.gif)

You stay in charge of the text. What the model writes is tinted so you can tell it apart, a proposal waits for your yes, and every earlier version can be brought back.

Everything also works without a model. Confirmed on Linux and macOS, not tested on Windows.

## Working together

### Discuss a passage where it stands

Select some text and start a thread on it. The model answers there, and the conversation stays attached to those words until you resolve it.

![Commenting on a selection and getting an answer in the thread](docs/images/thread.gif)

### Let it suggest, and decide

A proposal shows the old words and the new ones side by side. Accept puts it in the document, and you can undo that.

![Accepting a proposed change](docs/images/proposal.gif)

### Write at the same time

The model edits the live document, not a copy, so neither of you overwrites the other. Turn on "sees your edits" and it follows what you change as you go.

![Changing a line and the model answering about it unasked](docs/images/listening.gif)

### Talk about the draft

The chat stays beside the page. Replies can draw diagrams and offer answers to pick.

![Asking a question and picking an answer](docs/images/chat.gif)

## Diagrams in the text

Write a [Mermaid](https://mermaid.js.org) or [Typst](https://typst.app) block and it is drawn in the page. The model can write them too, and a diagram from the chat goes into the document with one click.

![A Typst timeline and a Mermaid flowchart in a document](docs/images/diagrams.png)

## The writer itself

Documents open rendered, and you can add to them right there or switch to plain markdown.

![Adding a task from the rendered page and ticking it](docs/images/add.gif)

- **Versions.** Saved as you type, with a history you can look through and restore from.
- **Private notes.** Markdown comments that stay out of the finished page.
- **Code files.** Colours and line numbers for some twenty languages.
- **Tickets.** Your [beads](https://github.com/gastownhall/beads) tracker beside the page.
- **Books.** Read a folder as a book and export it as an EPUB.
- **Phone and tablet.** The same page, laid out for a small screen.

<p align="center"><img src="docs/images/phone.png" alt="Comments on a phone" width="300"></p>

## Run it

You need Python 3.10 or later.

```
git clone https://github.com/jeanhaley32/vessel-writer && cd vessel-writer
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
WRITER_PAGE=next ./run.sh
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
| `WRITER_PAGE=next` | Uses the current page. Without it you get the earlier one |
| `WRITER_TOKEN` | The password for your writer |
| `WRITER_ROOT` | Where documents are kept |
| `WRITER_RELAY_CHAT` | The address of a chat relay, which turns on the assistant's parts |
| `WRITER_TICKETS=1` | Turns on tickets. Set `WRITER_TICKETS_DIR` to the beads project |

Every setting is in [docs/configuration.md](docs/configuration.md).

## Suggested: set it up with Claude

The writer is at its best with a model beside it. Claude is the only one supported today. It runs as [Claude Code](https://claude.com/claude-code) on your own machine, signed in with your own Anthropic account. What it reads from your documents is sent to Anthropic. It connects through two pieces, and you need both:

- **[agent-relay](https://github.com/jeanhaley32/agent-relay)** is how the writer reaches Claude. It carries the chat, and it tells Claude when you comment, reply or change the text. Without it Claude never hears from the page. It is a separate program, and needs Tailscale, which is how it knows a message is from you, and a proxy such as nginx in front.
- **`writer-mcp`** is how Claude reaches the writer: reading documents, answering in threads, proposing changes and writing. It comes with this repository and needs Go 1.25 or later to build.

The relay gives whoever can chat a Claude session with access to your machine. Read its [SECURITY.md](https://github.com/jeanhaley32/agent-relay/blob/main/SECURITY.md) before turning it on.

Claude can do the setup. Open Claude Code in the `vessel-writer` folder and paste this:

```
Set up vessel-writer on this machine for me. Read README.md and deploy/ first,
then work in steps and stop for my OK before anything that needs sudo or opens
a port.

1. Create the Python environment, start the writer with WRITER_PAGE=next, and
   check that http://127.0.0.1:8791 answers.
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

A FastAPI server and a browser page with no build step. Documents are edited live through Yjs and CodeMirror. An assistant connects through `writer-mcp`, a small Go program.

More in [docs](docs): [every feature in detail](docs/features.md), [how documents are stored](docs/storage.md), [writer-mcp](docs/writer-mcp.md), and [working on the code](docs/development.md).

## License

MIT, see [LICENSE](LICENSE). Bundled libraries keep their own licenses, listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
