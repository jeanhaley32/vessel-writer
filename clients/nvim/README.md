# Writer for Neovim

Code in Neovim with whoever is behind a writer. Your buffer goes to them as you type, their comments hang under the
lines they are about, and the writer's chat opens in a split. Nothing runs on your computer but Neovim and `curl`.

Needs Neovim 0.10 or later, `curl` and `git`.

## Install

Get the code: `git clone https://github.com/jeanhaley32/vessel-writer ~/src/vessel-writer`

With lazy.nvim:

```lua
{
  dir = '~/src/vessel-writer/clients/nvim',
  lazy = false,
  config = function()
    require('writer').setup {
      partners = {
        rodin = { url = 'http://writer.example/writer', name = 'Rodin' },
        office = { url = 'https://office.example/writer', name = 'Office', token_file = '~/.config/writer/office' },
      },
    }
  end,
}
```

Without a plugin manager, put this in `init.lua` before the same `setup` call:

```lua
vim.opt.rtp:prepend(vim.fs.normalize '~/src/vessel-writer/clients/nvim')
```

A partner is a name and the address of a writer. Give a `token_file` if that writer has a login. `auto = false` stops
projects from connecting when you open a file. `never = { 'acme' }` on a partner refuses any repository with that word
in a remote's address, which keeps an employer's code from going to the wrong one.

## Use

Type `:Writer`, in a file or an empty window, or start with `nvim hello.py +Writer`. It saves the file if it is new,
asks who to share the project with, shares it, and opens the chat beside it. After the first time, files in that
project connect by themselves, new ones when they are saved.

A project is the file's git repository, or without one the folder you are in, or else the file's own folder. A new
file with no folder of its own goes into `~/projects/scratch` (`scratch` in the setup changes that).

| Command | What it does |
| --- | --- |
| `:Writer` | work together: share this file, let changes land in it, open the chat |
| `:Writer status` | who you are connected to |
| `:Writer ask why is this slow?` | ask about this line, or the selected ones |
| `:Writer thread` | open the comment on this line: `r` replies, `x` resolves, `q` closes |
| `:Writer reply`, `:Writer resolve` | the same, without the window |
| `:Writer next`, `:Writer prev` | move between comments |
| `:Writer chat` | the chat, in a split. `Ctrl-S` sends. With lines selected, ask about them there |
| `:Writer diff`, `:Writer take`, `:Writer drop` | look at a suggested change, use it, or refuse it |
| `:Writer edits off` | changes in this project wait for `take`. `on`: they land in the file. Remembered |
| `:Writer every 30` | your partner gets what you typed every 30 seconds at most. `ask`: only when you save |
| `:Writer send` | send it now, without saving |
| `:Writer follow off` | your partner sees comments and chat, not your typing. `on`: both |
| `:Writer init rodin office` | say who this project may be shared with, without the questions |
| `:Writer start office`, `:Writer stop` | share this file with that partner, or stop |

Saving the file sends it now, whatever `every` says, so `:Writer every ask` and your usual save key make a good pair.

Keys start with `<leader>r`, which is Space then `r` in most setups: `r` work together (the same as `:Writer`), `a` ask about the
line or the selection, `t` thread, `c` chat, `n` next comment, `x` resolve. One that already does something is left
alone. `keys = '<leader>w'` in the setup moves them, `keys = false` leaves them out.

`every` and `follow` are settings of the writer, so they hold for documents you write there too.

For a statusline: `%{v:lua.require'writer'.status()}`.

## What is shared

The file on your disk is the real one. The writer holds a copy at `code/<project>/<file>`, with its history, and the
copy stays there after you close the file.

The answer to that question goes in `.writer.json`, which is kept out of git:

```json
{ "partners": ["rodin"], "edits": true }
```

- A folder without that file shares nothing, and your home folder can't be shared whole.
- Only the partners it lists can be used there, so a work project that lists only `office` can't be sent anywhere else.
- Neovim asks before it trusts a `.writer.json` it hasn't seen, and again if one changes.
- Never sent: files git ignores, files that look like keys or credentials, links to outside the project, anything over
  512 KB. The check is on names. A password typed into an ordinary file is sent like the rest of it.
- In a git repository your partner also gets `git-state.txt`: the remote's address, the branch, the last commit the
  remote has, and a diff of everything since, committed or not, without the files that look private. With that they can
  get the rest of the repository from where it is hosted. It is brought up to date when you open or save a shared file.
- With `"edits": true` your partner's changes land in the open file, and one undo takes one back. With `false` they
  wait as a suggestion.

If you and your partner change the same line at the same moment, both versions are kept, one above the other.

## Tests

`tests/run.sh` drives a real Neovim against a real writer on spare ports. `UVICORN` names the writer's uvicorn.
