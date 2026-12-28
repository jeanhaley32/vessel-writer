# School mode

The scripts it runs are described in [school.md](school.md).

One student gets the lessons room and nothing else; the assistant drives the lessons as before. Set on a second instance (own port, own state directory, own `LESSONS_PG_DSN`), never the owner's.

| Variable | Meaning |
|---|---|
| `SCHOOL_MODE=1` | Turn it on. Requires `WRITER_TOKEN`, which is how the assistant reaches the lesson API |
| `ACCESS_TEAM`, `ACCESS_AUD`, `ACCESS_EMAILS` | Cloudflare Access team name, application audience tag, allowed emails (comma list). All three turn identity on |
| `LESSONS_SOURCE`, `LESSONS_ACTOR` | Source label and event actor for the student's lines |
| `LESSONS_PLAYER_NOTE` | A line put first in every message to the assistant, saying who is speaking and what they may not do |
| `LESSONS_ANSWER_URL` | Base URL the assistant answers on, named in each message |
| `LESSONS_CHARACTER` | The player's character name |
| `LESSON_SCRIPT`, `LESSON_SCRIPT_STATE` | The world's script and the progress file |
| `SCHOOL_WORKSPACE`, `SCHOOL_IMAGE`, `SCHOOL_CHECKS_DIR`, `SCHOOL_REQUESTS_FILE` | The student's workspace on this machine, the image checks run in, where the checks live, where lesson requests are written |
| `PEER_URL`, `PEER_TOKEN_FILE`, `PEER_SECRET_FILE` | The other instance, the secret to send it, and the secret it must send here. Gives the common room and the other player's marker |

Threat model:

- The student reaches the writer only through Cloudflare Access. Every request must carry the Access JWT, verified against the team's keys, our audience, the issuer, the expiry and the email list. Anything else is 401.
- The student role may fetch the lessons page and its static assets, read lesson state, and post input, widget actions and notes. Every other route, websocket included, is 404.
- The login POST is closed to anything that came through Cloudflare, so the writer token cannot be guessed there. School mode refuses to start unless every setting that would otherwise fall back to the owner is set.
- Student posts must be JSON from the page's own origin, and are rationed (a line every 1.5 s, 200 an hour).
- The proctor pipes a check script that lives outside the student's workspace into a throwaway container with no network, his workspace mounted read-only, a memory and process cap, and a timeout inside. Nothing the student wrote runs on the host.
- The student's lines reach the assistant flattened to one line under a note that he is a student, so nothing he types can pass as another header.

`script.json` gains `exercises` (a folder, a check, pass and fail beats), `request` (the acknowledgement beats) and the student types `submit` to hand in work or `request: a topic` to ask for a lesson. See `docs/school.md`.
