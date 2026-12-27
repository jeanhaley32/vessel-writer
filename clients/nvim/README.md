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
projects from connecting when you open a file.

## Use

In a project, once: `:Writer init rodin`. This says who the folder may be shared with, and shares the current file.
The project is the file's git repository, or without one the folder you are in, or else the file's own folder.
For a new file, save it first: `:w ++p ~/projects/try/hello.py` makes the folder too.
After that, files you open in the project connect by themselves.

| Command | What it does |
| --- | --- |
| `:Writer` | who you are connected to |
| `:Writer ask why is this slow?` | ask about this line, or the selected ones |
| `:Writer thread` | open the comment on this line: `r` replies, `x` resolves, `q` closes |
| `:Writer reply`, `:Writer resolve` | the same, without the window |
| `:Writer next`, `:Writer prev` | move between comments |
| `:Writer chat` | the chat, in a split. `Ctrl-S` sends. With lines selected, ask about them there |
| `:Writer diff`, `:Writer take`, `:Writer drop` | look at a suggested change, use it, or refuse it |
| `:Writer edits on` | let changes land in this buffer. One undo takes one back |
| `:Writer follow on` | your partner reads along as you type. `off`: only when you ask |
| `:Writer start office`, `:Writer stop` | share this file with that partner, or stop |

There are no default keys. For example:

```lua
vim.keymap.set({ 'n', 'x' }, '<leader>wa', ':Writer ask<CR>')
vim.keymap.set('n', '<leader>wt', '<cmd>Writer thread<CR>')
vim.keymap.set('n', '<leader>wc', '<cmd>Writer chat<CR>')
vim.keymap.set('n', ']w', '<cmd>Writer next<CR>')
vim.keymap.set('n', '[w', '<cmd>Writer prev<CR>')
```

For a statusline: `%{v:lua.require'writer'.status()}`.

## What is shared

The file on your disk is the real one. The writer holds a copy at `code/<project>/<file>`, with its history, and the
copy stays there after you close the file.

`:Writer init` writes `.writer.json` and keeps it out of git:

```json
{ "partners": ["rodin"], "edits": false }
```

- A folder without that file shares nothing, and your home folder can't be shared whole. Only the partners it lists can be used there, so a work project that
  lists only `office` can't be sent anywhere else.
- Neovim asks before it trusts a `.writer.json` it hasn't seen, and again if one changes.
- Never sent: files git ignores, files that look like keys or credentials, links to outside the project, anything over
  512 KB. The check is on names. A password typed into an ordinary file is sent like the rest of it.
- `"edits": true` lets changes land in the buffer without asking. Otherwise they wait as a suggestion.

If you and your partner change the same line at the same moment, both versions are kept, one above the other.

## Tests

`tests/run.sh` drives a real Neovim against a real writer on spare ports. `UVICORN` names the writer's uvicorn.
