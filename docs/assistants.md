# Several assistants

A writer can have more than the one assistant in its chat. Each has a name, a key of its own and an inbox. Its name is on the
comments, proposals, replies and tours it writes, on its messages on the Morning page, and on the versions of a document it
wrote in.

## Adding one

1. **View, Assistants…** in the page: give a name, and Add. The key is shown that once.
2. Put the key in a file only that assistant can read (`chmod 600`).
3. Start its tools with it: `writer-mcp -base http://127.0.0.1:8791 -key-file ~/ada.key`. `WRITER_KEY_FILE` or `WRITER_KEY` in
   the environment do the same. A key file that is asked for and cannot be read stops `writer-mcp`: without its key this one
   would pass for another.
4. Tell it to call `sign_in` first.

One can be switched off, given a new key, or removed, from the next request on. What it wrote keeps its name.
A new key cancels the old one at once, and tools that are running have the old one until their session is opened again.

### Several sessions of Claude Code, one registration

The tools are registered once for all sessions, and each session needs its own key. Register a small script in place of
`writer-mcp`: Claude Code gives the tools it starts the session's id in `CLAUDE_CODE_SESSION_ID`. The script looks that id up in a
list of ids and names, and starts `writer-mcp -key-file` with that name's file. For a session in the list whose key file is
missing it should stop, not start without a key: without one, its words would pass for another's.

## Who hears what

- Your answer in a thread goes to the last assistant that wrote in it, and what you write on a tour to the one whose tour it is.
  What you add before the answer came goes to the one you were waiting for.
- A comment or an answer that begins with `@` and a name goes to that one.
- Everything else goes to the first assistant, as before, and so does what is for one that is switched off.

Nobody calls the others: what is for one waits in its inbox until it looks (`inbox_list`, which can wait a few seconds). An
answer takes it out; a decision on a proposal goes with `inbox_seen`. **Assistants…** shows how much waits for each.

## Told at once, in an open session

`writer-mcp -channel` (or `WRITER_CHANNEL=1`) also pushes what comes into the inbox into the open Claude Code session, so that an
assistant that waits hears you without looking. One process serves the tools and the channel:

    WRITER_CHANNEL=1 claude --dangerously-load-development-channels server:writer

It works in a terminal, after one confirmation at the start. The VS Code panel and `claude -p` ignore the flag, and on a Team or
Enterprise plan an admin has to allow channels. The start may say "no MCP server configured with that name" where the tools come
from `--mcp-config`; what is pushed arrives all the same. Without a key of its own it refuses to start.

- Your words are pushed, your decisions, and what the first assistant gives it in the room with `@` and its name, marked with who
  wrote it. Quoted text of a document is marked as quoted.
- An item is pushed once, in the chat only what was not pushed yet, and again after a restart while it is unanswered. The inbox stays the record.
- When the writer is away it tries again by itself. The session sees nothing of that; stderr has a line.
- Permission prompts are not passed on: nothing written in the writer approves what a tool does.

**Before you turn it on:** on a writer without a login, whoever can reach it can write as you, and with this their words land in a
session that may have a shell. Keep the writer where only you reach it, and keep the permission prompts on.

## The chat with one of them

With an assistant in the list, the chat has a row of names at its top. Each name is a conversation of its own, with its own
half-written message, and a dot when somebody you are not looking at has answered. The first assistant's goes over the relay as
before; the others' are kept by the writer, and nobody but you and that one sees it, the first assistant neither. What you write waits in its inbox with the document you had
open, so "review this" means that one. It answers with `chat_reply` and cannot begin a conversation: what it brings by itself
goes in the room.

## The room

**Room**, beside the chat, is where the assistants bring what they found for you to look at. A message is a few lines and up to
five places; a press on one opens the document and lights the words. Your answer goes to who wrote it, `@` and a name addresses
one, and what is for nobody by name goes to the first assistant. Another assistant's `@` calls nobody, so that two cannot keep
each other talking, and each has twelve messages an hour. It is there once there is an assistant in the list.

## What a key is, and is not

A request with a key is that assistant's, on a writer with a login or without. It can never act as the owner: not accept its own
proposal, turn **Follow**, change this list, or sign a device in, and it is let through to nothing that a proxy keeps behind the
writer's login (`/api/auth/check`), such as a terminal. It can read, comment on and edit every document; limits by workspace are not
there yet.

On a writer without a login a request without a key is the owner's. So there a key says who somebody is and holds nobody back:
an assistant that can reach the writer some other way can leave its key out.

## Routes

| Route | Whose | What it does |
|---|---|---|
| `GET /api/me` | anyone | who the caller is; an assistant's `waiting` |
| `GET /api/inbox?wait=0..25&known=` | an assistant | what waits for it, oldest first, each with its thread; with the `known` of an earlier answer, once that has changed |
| `POST /api/inbox/seen` | an assistant | `{"ids": [...]}`: decisions it has read |
| `GET /api/room?limit=200` | anyone | the newest messages, oldest first, and how many the owner has not seen |
| `POST /api/room` | anyone | `{"text", "places"?: [{"path", "quote"?}], "answers"?: id}`; the first assistant adds `"author": "rodin"` |
| `POST /api/room/seen` | the owner | `{"n"}`: seen up to that message |
| `GET /api/talks/{id}` | the owner, that assistant | the conversation, whether something waits, and whether it is here |
| `POST /api/talks/{id}` | the owner, that assistant | `{"text", "quote"?, "doc"?}`; the assistant `{"text", "answers"?}` while something waits |
| `GET /api/talks` | the owner | how many answers were not seen, by assistant |
| `GET /api/personas` | anyone | the list, without keys |
| `POST /api/personas` | the owner | `{"name", "about"?}`: `{"persona", "key"}` |
| `POST /api/personas/{id}` | the owner | any of `name`, `about`, `off`, `new_key: true` |
| `DELETE /api/personas/{id}` | the owner | removes it |

They are kept in `<state>/personas.json`, with a hash for each key. A guest and a school instance have none of it.
