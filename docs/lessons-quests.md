# Quests in script.json

Each entry of `"quests"` in a world's script.json:

    {"id": "ep1", "title": "The flyer", "giver": "Dutch", "text": "Someone pinned a flyer...",
     "kind": "main",
     "given": "talk:dutch",
     "steps": [
       {"flag": "ep1_a1", "text": "Read the flyer and tell Dutch what it says", "at": {"npc": "dutch"}},
       {"flag": "ep1_a2", "text": "Find the copy shop and ask who printed it", "at": {"floor": "midtown", "room": "m_copyshop"}}
     ]}

- `kind`: `"main"` or `"side"`. Default `"main"`. The tracker lists the two apart.
- `given`: the flag that makes the quest appear. Until it is set the player sees nothing of it.
- `steps`: the objectives, in order. Each has the `flag` that marks it done, the `text` shown to the
  player, and optionally `at`, where to go for it. `text` defaults to the script's `"log"` line for
  that flag, then to the flag name.
- `at` is `{"floor": floorId, "room": roomId}` (the marker sits at the room's centre; `floor` may be
  left out when room ids are unique) or `{"npc": thingId}` (the marker sits on that person's tile).
  A single-floor world uses floor id `ground`.
- `needs`, the older form (a list of flags), still works: with no `steps`, the objectives are the
  `needs` flags, worded from `"log"`. Such a quest has no `at`, so no "Show on map" button.
- `title`, `giver` and `text` are as before.

Status:

- open once `given` is set; done when every step's flag is set.
- the next objective is the first step whose flag is not set; the quest's place on the map is that
  step's `at`.
- progress reads `done steps of all steps`.

What the page gets (panel `quests`, widget `quests.html`):

    {"nonce": n, "main": [quest...], "side": [quest...]}
    quest = {"id", "title", "giver", "status": "open"|"done", "progress": "2 of 3", "text",
             "objectives": [{"text", "done", "at"}], "next": {"text", "at"} | null}

`nonce` is derived from the session id, so it changes only when a new session starts.

The player's "Show on map" sends `{show: questId}` to the quests panel. The writer answers it itself
(no assistant turn): it puts `marks` (one per open quest's next objective) and `focus` (that quest's
id) into the campus panel's data and asks the page to open the stage.
