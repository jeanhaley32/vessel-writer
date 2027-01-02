-- Drives a second Neovim the way a person would, and plays the partner through writer's own API.
local work, plugin, writer, locked = vim.env.WORK, vim.fs.normalize(vim.env.PLUGIN), vim.env.WRITER, vim.env.LOCKED
local failed, passed = 0, 0

local function api(method, path, body)
  local cmd = { 'curl', '-s', '-X', method, '-H', 'Content-Type: application/json', writer .. path }
  if body then vim.list_extend(cmd, { '-d', vim.json.encode(body) }) end
  local out = vim.system(cmd):wait().stdout
  local ok, data = pcall(vim.json.decode, out)
  return ok and data or out
end
local function stored(path) return api('GET', '/api/doc?collab=1&path=' .. path).content end
local function partner_edit(path, anchor, text) return api('POST', '/api/doc/edit', { path = path, ops = { { op = 'replace', anchor = anchor, text = text } } }) end

local function eventually(what, fn, ms)
  local ok, result
  vim.wait(ms or 5000, function()
    ok, result = pcall(fn)
    return ok and result
  end, 20)
  if ok and result then
    passed = passed + 1
  else
    failed = failed + 1
    print('FAIL  ' .. what .. (ok and '' or '  ' .. tostring(result)))
  end
end
local function check(what, value)
  eventually(what, function() return value end, 1)
end

local function write(file, text)
  vim.fn.mkdir(vim.fs.dirname(file), 'p')
  local f = assert(io.open(file, 'w'))
  f:write(text)
  f:close()
end

local function editor()
  vim.env.HOME = work .. '/home'
  local chan = vim.fn.jobstart({ vim.v.progpath, '--clean', '--embed', '--headless' }, { rpc = true })
  local self = {}
  function self.lua(code, ...) return vim.rpcrequest(chan, 'nvim_exec_lua', code, { ... }) end
  function self.cmd(c) return vim.rpcrequest(chan, 'nvim_command', c) end
  function self.keys(k) vim.rpcrequest(chan, 'nvim_input', k) end
  function self.text() return table.concat(vim.rpcrequest(chan, 'nvim_buf_get_lines', 0, 0, -1, false), '\n') .. '\n' end
  function self.status() return self.lua "return require('writer').status()" end
  function self.said(words) return self.lua('return table.concat(_G.notes, "\\n")'):find(words, 1, true) end
  function self.quit()
    pcall(vim.rpcnotify, chan, 'nvim_command', 'qa!')
    vim.fn.jobwait({ chan }, 4000)
  end
  self.lua(
    [[
    local plugin, writer, locked, work = ...
    vim.opt.rtp:prepend(plugin)
    vim.cmd.runtime 'plugin/writer.lua'
    vim.o.columns, vim.o.lines, vim.o.swapfile = 140, 50, false
    _G.notes, _G.answers = {}, {}
    vim.notify = function(m) table.insert(_G.notes, m) end
    vim.ui.input = function(_, done) done(table.remove(_G.answers, 1)) end
    vim.ui.select = function(items, _, done) done(table.remove(_G.answers, 1), 1) end
    vim.keymap.set('n', '<leader>rn', 'zz')
    require('writer').setup { scratch = '~/projects/scratch', partners = {
      rodin = { url = writer, name = 'Rodin', never = { 'BigCorp' } },
      vit = { url = locked .. '/', name = 'Vit', token_file = work .. '/token' },
      stranger = { url = locked, name = 'Stranger' },
    } }
  ]],
    plugin,
    writer,
    locked,
    work
  )
  return self
end

-- Changes put into a buffer give exactly the text that was sent, whatever the two look like.
do
  vim.opt.rtp:prepend(plugin)
  local text = require 'writer.text'
  local words, wrong = { 'a', 'b', 'é', '日本', '', '  x', 'a b', 'ab', '\tz' }, nil
  math.randomseed(7)
  local function some()
    local lines = {}
    for i = 1, math.random(0, 7) do
      lines[i] = words[math.random(#words)] .. words[math.random(#words)]
    end
    return table.concat(lines, '\n') .. (math.random(4) == 1 and '' or '\n')
  end
  local buf = vim.api.nvim_create_buf(false, true)
  for _ = 1, 3000 do
    local old, new = some(), some()
    text.apply(buf, old)
    text.apply(buf, new)
    if text.get(buf) ~= new then wrong = wrong or vim.inspect { old, new, text.get(buf) } end
  end
  check('3000 random changes come out exact ' .. (wrong or ''), not wrong)
end

local go = 'package main\n\nimport "fmt"\n\nfunc a() {\n\tfmt.Println("a")\n}\n\nfunc b() {\n\tfmt.Println("b")\n}\n'
local dir, file = work .. '/demo', work .. '/demo/main.go'
local path = 'code/demo/main.go'
write(file, go)
write(work .. '/token', 'open-sesame\n')
vim.system({ 'git', 'init', '-q', dir }):wait()

-- Nothing leaves a folder that hasn't been set up.
local e = editor()
e.cmd('edit ' .. file)
e.cmd 'Writer start'
check('a folder with no .writer.json shares nothing', e.said 'run :Writer init')
e.cmd 'Writer init rodin'
eventually('init shares the file', function() return stored(path) == go end)
check('.writer.json is kept out of git', vim.system({ 'git', 'status', '--porcelain' }, { cwd = dir, text = true }):wait().stdout:find '%.writer' == nil)
eventually('the statusline names the partner', function() return e.status() == 'Rodin' end)

-- Typing goes up without saving.
e.keys 'gg/Println("a")<CR>f"laXYZ<Esc>'
eventually('typing reaches writer before a save', function() return stored(path):find('aXYZ', 1, true) end)
check('the file on disk is untouched', io.open(file):read '*a' == go)

-- A partner's changes land in the file, unless the project says they may only suggest.
partner_edit(path, 'Println("b")', 'Println("bee")')
eventually('a change lands in the open file by itself', function() return e.text():find('Println("bee")', 1, true) end)
e.keys 'u'
eventually('and one undo takes it back on both sides', function() return not e.text():find('bee', 1, true) and stored(path) == e.text() end)
e.cmd 'Writer edits off'
check('off is written to the project', io.open(dir .. '/.writer.json'):read('*a'):find '"edits": false')
partner_edit(path, 'Println("b")', 'Println("bee")')
eventually('a change waits as a suggestion', function() return e.status() == 'Rodin, suggested change' end)
check('the buffer is left alone', e.text():find('Println("b")', 1, true))
e.keys 'Go// mine<Esc>'
eventually('typing on keeps the suggestion', function()
  local t = stored(path)
  return t:find('// mine', 1, true) and t:find('bee', 1, true)
end)
e.cmd 'Writer diff'
check('the suggestion opens beside the file', e.lua 'return #vim.api.nvim_list_wins()' == 2 and e.text():find('bee', 1, true))
e.cmd 'Writer take'
check('taking it closes that window and leaves diff mode', e.lua 'return #vim.api.nvim_list_wins() == 1 and not vim.wo.diff')
eventually('take puts it in the buffer', function() return e.text():find('bee', 1, true) and e.text():find('// mine', 1, true) end)
e.keys 'u'
eventually('one undo takes it back, and only it', function() return not e.text():find('bee', 1, true) and e.text():find('// mine', 1, true) end)
eventually('the undo reaches writer', function() return not stored(path):find('bee', 1, true) end)
partner_edit(path, 'Println("b")', 'Println("no")')
eventually('a second suggestion arrives', function() return e.status():find 'suggested' end)
e.cmd 'Writer drop'
eventually('drop removes it from writer', function() return stored(path) == e.text() and e.status() == 'Rodin' end)

-- With edits on, changes land while you type.
e.cmd 'Writer edits on'
local before = e.lua 'return vim.fn.undotree().seq_cur'
partner_edit(path, 'func b() {\n\tfmt.Println("b")\n}', '// b says b.\nfunc b() {\n\tfmt.Println("bee")\n\tfmt.Println("again")\n}')
eventually('an edit lands in the buffer', function() return e.text():find('again', 1, true) end)
e.keys 'u'
eventually('an edit of several places is one undo', function() return not e.text():find('again', 1, true) and not e.text():find('says b', 1, true) end)
check('undo went back exactly one step', e.lua 'return vim.fn.undotree().seq_cur' == before)
eventually('writer agrees after the undo', function() return stored(path) == e.text() end)

e.keys 'Goone'
eventually('typing', function() return stored(path):find('\none\n', 1, true) end)
partner_edit(path, 'package main', 'package main // theirs')
eventually('an edit lands in the middle of an insert', function() return e.text():find('// theirs', 1, true) end)
e.keys ' two<Esc>u'
eventually('undo takes back what you typed since', function() return e.text():find('\none\n', 1, true) and e.text():find('// theirs', 1, true) end)
e.keys 'u'
eventually(
  'then the edit, leaving what you typed before it',
  function() return e.text():find('\none\n', 1, true) and not e.text():find('// theirs', 1, true) end
)

e.keys 'ggO'
for i = 1, 40 do
  e.keys(('// typed %d<CR>'):format(i))
  if i % 4 == 0 then api('POST', '/api/doc/edit', { path = path, ops = { { op = 'append', text = ('// partner %d\n'):format(i) } } }) end
  vim.wait(30)
end
e.keys '<Esc>'
eventually('both sides hold the same text after typing together', function()
  local t = stored(path)
  return t == e.text() and t:find '// partner 40\n' and t:find '// typed 40\n'
end)
local final, whole = e.text(), true
for i = 1, 40 do
  local _, n = final:gsub('// typed ' .. i .. '\n', '')
  whole = whole and n == 1
  if i % 4 == 0 then
    _, n = final:gsub('// partner ' .. i .. '\n', '')
    whole = whole and n == 1
  end
end
check('nothing typed on either side was lost or doubled', whole)

-- Comments.
e.keys '/func a<CR>'
eventually('the cursor is on func a', function() return e.lua 'return vim.api.nvim_get_current_line()' == 'func a() {' end)
e.cmd 'Writer ask why is this here?'
local asked
eventually('a question reaches writer with its line', function()
  asked = api('GET', '/api/comments?path=' .. path).comments[1]
  return asked.text == 'why is this here?' and asked.quote == 'func a() {' and asked.author == 'jean'
end)
local function hanging()
  return e.lua [[
    local ns, out = vim.api.nvim_get_namespaces()['writer-comments'], {}
    for _, m in ipairs(vim.api.nvim_buf_get_extmarks(0, ns, 0, -1, { details = true })) do
      for _, l in ipairs(m[4].virt_lines or {}) do
        local t = ''
        for _, c in ipairs(l) do t = t .. c[1] end
        out[#out + 1] = vim.api.nvim_buf_get_lines(0, m[2], m[2] + 1, false)[1] .. ' <- ' .. t
      end
    end
    return table.concat(out, '\n')
  ]]
end
-- Each change is let arrive before the partner makes the next.
eventually('the question hangs under its line', function() return hanging():find('func a() { <-   │ why is this here?', 1, true) end)
api('POST', '/api/comments/reply', { path = path, id = asked.id, author = 'rodin', text = 'It prints a.' })
eventually('a reply is counted under it', function() return hanging():find('1 reply', 1, true) end)
api('POST', '/api/comments', { path = path, author = 'rodin', text = 'Name this better.', quote = 'func b() {' })
eventually('a partner comment is announced', function() return e.said 'Rodin commented on line' end)
eventually('comments hang under their own lines', function()
  local h = hanging()
  return h:find('func a() { <-   │ why is this here?', 1, true) and h:find('func b() { <-   │ Name this better.', 1, true) and h:find('1 reply', 1, true)
end)
e.keys 'ggO// pushed down<CR>// again<Esc>'
eventually('a comment moves with its code', function()
  return vim.startswith(e.text(), '// pushed down\n// again\n') and hanging():find('func b() { <-   │ Name this better.', 1, true)
end)
e.cmd 'Writer next'
eventually('next goes to a comment', function() return e.lua 'return vim.api.nvim_get_current_line()' == 'func a() {' end)
e.cmd 'Writer thread'
eventually('the thread shows the reply', function() return e.text():find('It prints a.', 1, true) end)
e.keys 'q'
eventually('the thread window closes', function() return e.lua 'return vim.api.nvim_win_get_config(0).relative' == '' end)
e.cmd 'Writer reply thanks'
eventually('a reply is sent', function() return #api('GET', '/api/comments?path=' .. path).comments[1].replies == 2 end)
e.cmd 'Writer resolve'
eventually(
  'resolve takes it away',
  function() return not hanging():find('why is this here', 1, true) and #api('GET', '/api/comments?path=' .. path).comments == 1 end
)

-- When the partner hears about typing.
api('PUT', '/api/listening', { listening = true })
e.cmd 'Writer every 30'
eventually('every takes a number of seconds', function() return api('GET', '/api/listening').every == 30 and e.said 'every 30 seconds at most' end)
e.cmd 'Writer every 2'
check('and refuses a silly one', e.said 'between 5 seconds and an hour')
e.cmd 'Writer every ask'
eventually('ask holds everything back', function() return api('GET', '/api/listening').every == 'ask' end)
e.keys 'Go// look at this<Esc>'
eventually('the change is held', function() return api('GET', '/api/listening').pending == 1 end)
check('nothing was sent', api('GET', '/api/listening').failed == 0)
e.cmd 'silent write'
eventually('saving sends it', function() return api('GET', '/api/listening').failed == 1 end)
eventually('and says so when it could not be sent', function() return e.said 'relay unreachable' end)
check('the keys are there', e.lua "return vim.fn.maparg('\\\\rt', 'n')" == '<Cmd>Writer thread<CR>')
check('a key in use is left alone', e.lua "return vim.fn.maparg('\\\\rn', 'n')" == 'zz')

-- Chat.
e.cmd 'Writer chat'
eventually('chat opens', function() return e.lua "return vim.fn.bufname():match 'say$'" == 'say' end)
eventually('and hears the relay', function() return vim.system({ 'curl', '-s', vim.env.RELAY .. '/streams' }):wait().stdout ~= '0' end)
e.keys 'ihello there<C-s>'
eventually('chat shows both sides', function()
  local log = e.lua "return table.concat(vim.api.nvim_buf_get_lines(vim.fn.bufnr 'writer-chat://rodin$', 0, -1, false), '\\n')"
  return log:find('**You**', 1, true) and log:find('heard: hello there', 1, true)
end)
e.keys '<Esc>'

e.cmd('drop ' .. file)
e.cmd 'Writer edits off'
-- Closing sends the last keystrokes, and a change made meanwhile is merged on the way back in.
e.cmd('drop ' .. file)
e.keys 'Go// last words<Esc>'
eventually('the last words are typed', function() return e.text():find('// last words', 1, true) end)
e.cmd 'silent write'
e.quit()
eventually('the last keystrokes went up on the way out', function() return stored(path):find('// last words', 1, true) end)
partner_edit(path, '// last words', '// last words, and a reply')
write(file, '// changed outside\n' .. io.open(file):read '*a')
e = editor()
e.cmd('edit ' .. file)
eventually('a trusted project starts by itself', function() return e.status():find 'Rodin' end)
eventually('changes on both sides while closed are merged', function()
  local t = stored(path)
  return t:find('// changed outside', 1, true) and t:find('and a reply', 1, true)
end)
eventually('and the partner half waits as a suggestion', function() return e.status():find 'suggested' end)
check('the project remembers that edits are off', not e.text():find('and a reply', 1, true))

-- What must stay here.
write(dir .. '/.env', 'KEY=1\n')
write(dir .. '/.gitignore', 'build/\n')
write(dir .. '/build/out.txt', 'x\n')
write(work .. '/elsewhere.txt', 'x\n')
vim.uv.fs_symlink(work .. '/elsewhere.txt', dir .. '/link.txt')
for name, why in pairs { ['.env'] = 'looks private', ['build/out.txt'] = 'git ignores' } do
  e.cmd('edit ' .. dir .. '/' .. name)
  e.cmd 'Writer start'
  check(name .. ' is refused', e.said(why))
end
e.cmd('edit ' .. dir .. '/link.txt')
e.cmd 'Writer start'
check('a link out of the project is not shared', e.status() == '')
check(
  'none of them reached writer',
  not vim.json.encode(api('GET', '/api/structure?all=1')):find('env', 1, true)
    and not vim.json.encode(api('GET', '/api/structure?all=1')):find('out.txt', 1, true)
)
e.cmd('edit ' .. file)
e.cmd 'Writer stop'
eventually('stop stops', function() return e.status() == '' end)
e.cmd 'Writer start vit'
check('a partner the project does not list is refused', e.said 'does not allow "vit"')

-- In a repository, the partner is told which version you are on and what you have changed since.
do
  local function sh(cwd, ...)
    local r = vim.system({ 'git', '-c', 'user.name=t', '-c', 'user.email=t@t', ... }, { cwd = cwd, text = true }):wait()
    assert(r.code == 0, r.stderr)
    return vim.trim(r.stdout)
  end
  local hub, clone = work .. '/hub.git', work .. '/proj'
  sh(work, 'init', '-q', '--bare', hub)
  sh(work, 'clone', '-q', hub, clone)
  write(clone .. '/lib.py', 'one = 1\n')
  write(clone .. '/secrets.yaml', 'a: 1\n')
  sh(clone, 'add', '-A')
  sh(clone, 'commit', '-qm', 'first')
  sh(clone, 'push', '-q', 'origin', 'HEAD')
  local pushed = sh(clone, 'rev-parse', 'HEAD')
  write(clone .. '/lib.py', 'one = 1\ntwo = 2\n')
  sh(clone, 'commit', '-qam', 'not pushed')
  write(clone .. '/lib.py', 'one = 1\ntwo = 2\nthree = 3\n')
  write(clone .. '/secrets.yaml', 'a: hunter2\n')
  write(clone .. '/new.py', '')
  sh(clone, 'remote', 'set-url', 'origin', 'https://me:ghp_token@example.com/me/proj.git')
  e.cmd('edit ' .. clone .. '/new.py')
  e.cmd 'Writer init rodin'
  local state = ''
  eventually('the repository state arrives', function()
    state = stored 'code/proj/git-state.txt' or ''
    return state:find('base: ' .. pushed, 1, true)
  end)
  check(
    'with unpushed and unsaved-to-git work',
    state:find('+two = 2', 1, true) and state:find('+three = 3', 1, true) and state:find('new files: new.py', 1, true)
  )
  check('without the token in the address', state:find('remote: https://example.com/me/proj.git', 1, true) and not state:find('ghp_token', 1, true))
  check('and without private files', not state:find('hunter2', 1, true) and not state:find('secrets.yaml', 1, true) and state:find('held back: 1', 1, true))
  e.keys 'iimport lib<Esc>'
  vim.system({ 'git', 'add', 'new.py' }, { cwd = clone }):wait()
  e.cmd 'silent write'
  eventually('saving brings it up to date', function() return stored('code/proj/git-state.txt'):find('+import lib', 1, true) end)
end

-- An employer's repository can't go to a partner who must never have it.
do
  local dir_ = work .. '/corp'
  vim.system({ 'git', 'init', '-q', dir_ }):wait()
  vim.system({ 'git', 'remote', 'add', 'upstream', 'git@github.com:bigcorp/app.git' }, { cwd = dir_ }):wait()
  write(dir_ .. '/a.py', 'x = 1\n')
  e.cmd('edit ' .. dir_ .. '/a.py')
  e.cmd 'Writer init rodin'
  check('sharing it is refused', e.said 'belongs to BigCorp' and not vim.uv.fs_stat(dir_ .. '/.writer.json'))
  write(dir_ .. '/.writer.json', '{ "partners": ["rodin"], "edits": true }')
  e.lua(
    [[local b = vim.fn.bufadd(...) vim.fn.bufload(b) vim.secure.trust { action = 'allow', bufnr = b } vim.api.nvim_buf_delete(b, { force = true }) _G.notes = {}]],
    dir_ .. '/.writer.json'
  )
  e.cmd 'Writer start'
  check('even when its .writer.json allows it', e.said 'belongs to BigCorp' and e.status() == '')
  check('and nothing was sent', not vim.json.encode(api('GET', '/api/structure?all=1')):find('code/corp', 1, true))
end

-- A writer with a login.
write(work .. '/office/a.py', 'print(1)\n')
e.cmd('cd ' .. work .. '/office')
e.cmd('edit ' .. work .. '/office/a.py')
e.cmd 'Writer init vit'
eventually('a writer with a token lets you in', function() return e.status() == 'Vit' end)
local cookies = vim.fn.glob(vim.env.XDG_STATE_HOME .. '/nvim/writer/vit.cookies')
check('the login is kept private', cookies ~= '' and vim.fn.getfperm(cookies) == 'rw-------')
write(work .. '/home/loose.py', 'print(1)\n')
for _, where in ipairs { work .. '/home', work } do
  e.cmd('cd ' .. where)
  e.cmd('edit ' .. work .. '/home/loose.py')
  e.lua '_G.notes = {}'
  e.cmd 'Writer init rodin'
  check('a file loose in the home folder is refused', e.said 'everything in your home folder')
end
e.cmd 'enew'
e.cmd 'Writer init rodin'
check('a file with no name is told to save first', e.said 'save the file first')
e.keys 'iprint(2)<Esc>'
e.cmd('write ++p ' .. work .. '/home/projects/try/new.py')
e.cmd 'Writer init rodin'
eventually('a new file saved into a folder of its own shares that folder', function() return stored 'code/try/new.py' == 'print(2)\n' end)
check('and nothing above it', not vim.uv.fs_stat(work .. '/home/.writer.json') and not vim.uv.fs_stat(work .. '/home/projects/.writer.json'))
write(work .. '/other/a.py', 'print(1)\n')
e.cmd('cd ' .. work .. '/other')
e.cmd('edit ' .. work .. '/other/a.py')
e.cmd 'Writer init stranger'
eventually('without the token it says so', function() return e.said 'set token_file' and e.status() == '' end)
e.quit()

-- One step: :Writer from an empty window, with nothing set up.
local function wins() return e.lua 'return #vim.api.nvim_tabpage_list_wins(0)' end
vim.fn.mkdir(work .. '/home', 'p')
e = editor()
e.cmd('cd ' .. work .. '/home')
e.keys 'iprint(3)<Esc>'
e.lua "_G.answers = { 'first.py', 'rodin' }"
e.cmd 'Writer'
eventually('an empty window becomes a shared file', function() return stored 'code/scratch/first.py' == 'print(3)\n' end)
eventually('with the chat beside it', function() return wins() == 3 end)
check('and you are still in the code', e.text() == 'print(3)\n' and e.lua 'return vim.bo.filetype' == 'python')
e.cmd 'Writer'
check('again only says who it is shared with', wins() == 3 and e.said 'writer: Rodin')
e.cmd 'only'
e.cmd 'Writer edits off'
e.keys '\\rr'
eventually(
  'one key turns edits on and opens the chat',
  function() return wins() == 3 and io.open(work .. '/home/projects/scratch/.writer.json'):read('*a'):find '"edits": true' end
)
partner_edit('code/scratch/first.py', 'print(3)', 'print(33)')
eventually('and a change lands', function() return e.text() == 'print(33)\n' end)
e.keys 'u'
eventually('undone', function() return stored 'code/scratch/first.py' == 'print(3)\n' end)
e.cmd 'only'
e.cmd 'enew'
e.lua "_G.answers = { 'second.py' }"
e.cmd 'Writer'
eventually(
  'the next one asks for a name and nothing else',
  function() return stored 'code/scratch/second.py' == '\n' or stored 'code/scratch/second.py' == '' end
)
e.cmd 'edit ~/projects/scratch/third.py'
e.keys 'iprint(5)<Esc>'
e.cmd 'silent write'
eventually('a new file in a shared folder joins when it is saved', function() return stored 'code/scratch/third.py' == 'print(5)\n' end)
e.cmd 'enew'
e.lua "_G.answers, _G.notes = { 'first.py' }, {}"
e.cmd 'Writer'
check('a name that is taken is not written over', e.said 'already exists' and io.open(work .. '/home/projects/scratch/first.py'):read '*a' == 'print(3)\n')
e.cmd 'edit fresh.py'
e.keys 'iprint(4)<Esc>'
e.cmd 'Writer'
eventually('a new file in the home folder goes to scratch', function() return stored 'code/scratch/fresh.py' == 'print(4)\n' end)
check('and not into the home folder', not vim.uv.fs_stat(work .. '/home/fresh.py') and not vim.uv.fs_stat(work .. '/home/.writer.json'))
e.cmd('edit ' .. work .. '/home/api/server.go')
e.keys 'ipackage api<Esc>'
e.lua '_G.answers = {}'
e.cmd 'Writer'
check('choosing nobody shares nothing', e.status() == '' and not vim.uv.fs_stat(work .. '/home/api/.writer.json'))
e.quit()

print(('%d passed, %d failed'):format(passed, failed))
os.exit(failed == 0 and 0 or 1)
