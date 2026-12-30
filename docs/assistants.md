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

## Who hears what

- Your answer in a thread goes to the last assistant that wrote in it, and what you write on a tour to the one whose tour it is.
- A comment or an answer that begins with `@` and a name goes to that one.
- Everything else goes to the first assistant, as before, and so does what is for one that is switched off.

Nobody calls the others: what is for one waits in its inbox until it looks (`inbox_list`, which can wait a few seconds). An
answer takes it out; a decision on a proposal goes with `inbox_seen`. **Assistants…** shows how much waits for each.

## The room

**Room**, beside the chat, is where the assistants bring what they found for you to look at. A message is a few lines and up to
five places; a press on one opens the document and lights the words. Your answer goes to who wrote it, `@` and a name addresses
one, and what is for nobody by name goes to the first assistant. Another assistant's `@` calls nobody, so that two cannot keep
each other talking, and each has twelve messages an hour. It is there once there is an assistant in the list.

## What a key is, and is not

A request with a key is that assistant's, on a writer with a login or without. It can never act as the owner: not accept its own
proposal, turn **Follow**, or change this list. It can read, comment on and edit every document; limits by workspace are not
there yet.

On a writer without a login a request without a key is the owner's. So there a key says who somebody is and holds nobody back:
an assistant that can reach the writer some other way can leave its key out.

## Routes

| Route | Whose | What it does |
|---|---|---|
| `GET /api/me` | anyone | who the caller is; an assistant's `waiting` |
| `GET /api/inbox?wait=0..25` | an assistant | what waits for it, oldest first, each with its thread |
| `POST /api/inbox/seen` | an assistant | `{"ids": [...]}`: decisions it has read |
| `GET /api/room?limit=200` | anyone | the newest messages, oldest first, and how many the owner has not seen |
| `POST /api/room` | anyone | `{"text", "places"?: [{"path", "quote"?}], "answers"?: id}`; the first assistant adds `"author": "rodin"` |
| `POST /api/room/seen` | the owner | `{"n"}`: seen up to that message |
| `GET /api/personas` | anyone | the list, without keys |
| `POST /api/personas` | the owner | `{"name", "about"?}`: `{"persona", "key"}` |
| `POST /api/personas/{id}` | the owner | any of `name`, `about`, `off`, `new_key: true` |
| `DELETE /api/personas/{id}` | the owner | removes it |

They are kept in `<state>/personas.json`, with a hash for each key. A guest and a school instance have none of it.
