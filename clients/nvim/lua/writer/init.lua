-- Code with whoever is behind a writer: your buffer goes to them as you type, and their comments and changes come back.
local chat = require 'writer.chat'
local comments = require 'writer.comments'
local http = require 'writer.http'
local project = require 'writer.project'
local repo = require 'writer.repo'
local Session = require 'writer.session'

local M = {}
local partners, order = {}, {}
local sessions = {} -- buffer -> session
local feeds = {} -- partner id -> its comment stream
local options = { auto = true, scratch = '~/projects/scratch', keys = '<leader>r' }

local function note(message, level) vim.notify('writer: ' .. message, level or vim.log.levels.INFO) end
local function warn(message) note(message, vim.log.levels.WARN) end

local KEYS = {
  { 'r', 'n', '<cmd>Writer<CR>', 'Share this file, open the chat' },
  { 'a', { 'n', 'x' }, ':Writer ask<CR>', 'Ask about this line' },
  { 't', 'n', '<cmd>Writer thread<CR>', 'Read the thread on this line' },
  { 'c', 'n', '<cmd>Writer chat<CR>', 'Chat' },
  { 'n', 'n', '<cmd>Writer next<CR>', 'Next comment' },
  { 'x', 'n', '<cmd>Writer resolve<CR>', 'Resolve this comment' },
}

-- Keys that already do something are left alone.
local function map_keys(prefix)
  for _, key in ipairs(KEYS) do
    for _, mode in ipairs(type(key[2]) == 'table' and key[2] or { key[2] }) do
      if vim.fn.maparg(prefix .. key[1], mode) == '' then vim.keymap.set(mode, prefix .. key[1], key[3], { silent = true, desc = key[4] }) end
    end
  end
end

-- opts.partners = { rodin = { url = 'http://host/writer', name = 'Rodin', token_file = '~/.config/writer/rodin' } }
function M.setup(opts)
  options = vim.tbl_extend('force', options, opts or {})
  partners, order = {}, {}
  for id, p in pairs(options.partners or {}) do
    if type(p.url) ~= 'string' or not p.url:match '^https?://[^/]+' then error(('writer: partner "%s" needs a url'):format(id)) end
    partners[id] = vim.tbl_extend('force', { name = id }, p, { id = id, url = (p.url:gsub('/+$', '')) })
    order[#order + 1] = id
  end
  table.sort(order)
  for group, link in pairs { WriterName = 'DiagnosticInfo', WriterText = 'Comment', WriterBorder = 'NonText' } do
    vim.api.nvim_set_hl(0, group, { link = link, default = true })
  end
  local group = vim.api.nvim_create_augroup('writer', {})
  local function consider(buf)
    if options.auto and project.root(buf) then vim.schedule(function() M.start(nil, buf, true) end) end
  end
  vim.api.nvim_create_autocmd({ 'BufReadPost', 'BufWritePost' }, { group = group, callback = function(ev) consider(ev.buf) end })
  for _, buf in ipairs(vim.api.nvim_list_bufs()) do -- files opened before a plugin manager loaded this
    if vim.api.nvim_buf_is_loaded(buf) and vim.api.nvim_buf_get_name(buf) ~= '' then consider(buf) end
  end
  -- Saving is how you say "look at this": the partner gets it now, whatever :Writer every says.
  vim.api.nvim_create_autocmd('BufWritePost', {
    group = group,
    callback = function(ev)
      local s = sessions[ev.buf]
      if not s then return end
      repo.tell(s.partner, project.root(ev.buf))
      M.send(s, true)
    end,
  })
  if options.keys then map_keys(options.keys) end
  vim.api.nvim_create_autocmd('VimLeavePre', { group = group, callback = M.leave })
end

local function watch_comments(partner)
  if feeds[partner.id] then return end
  feeds[partner.id] = http.stream(partner, '/api/comments/stream', function(event)
    local ok, message = pcall(vim.json.decode, event.data)
    if not ok or type(message) ~= 'table' then return end
    local path = message.path or type(message.comment) == 'table' and message.comment.path
    for _, s in pairs(sessions) do
      if s.partner == partner and s.path == path then comments.refresh(s) end
    end
  end, function(up)
    if not up then return end
    for _, s in pairs(sessions) do
      if s.partner == partner then comments.refresh(s) end -- what was said while it was down
    end
  end)
end

local function unwatch(partner)
  for _, s in pairs(sessions) do
    if s.partner == partner then return end
  end
  if feeds[partner.id] then feeds[partner.id].stop() end
  feeds[partner.id] = nil
end

function M.start(id, buf, quiet)
  buf = buf or vim.api.nvim_get_current_buf()
  if sessions[buf] or not vim.api.nvim_buf_is_loaded(buf) then return end
  local complain = quiet and function() end or warn
  local place, why = project.locate(buf)
  if not place then return complain(why) end
  local config
  config, why = project.read(place.root)
  if not config then return complain(why) end
  id = id or config.partners[1]
  if not vim.list_contains(config.partners, id) then return warn(('this project does not allow "%s"'):format(id)) end
  local partner = partners[id]
  if not partner then return warn(('no partner called "%s" in your setup'):format(id)) end
  local refusal = project.refused(place.root, partner)
  if refusal then return warn(refusal) end
  local s
  s = Session.new(buf, partner, place.path, config.edits ~= false, {
    note = note,
    change = function() vim.cmd.redrawstatus { bang = true } end,
    applied = function() comments.render(s) end,
    stopped = function(reason)
      sessions[buf] = nil
      comments.clear(s)
      unwatch(partner)
      if reason then warn(reason .. '. Sharing has stopped for this file.') end
      vim.cmd.redrawstatus { bang = true }
    end,
  })
  sessions[buf] = s
  watch_comments(partner)
  repo.tell(partner, place.root)
end

-- What you typed last goes up before Neovim closes, waiting a second at most.
function M.leave()
  local open = 0
  for _, s in pairs(sessions) do
    open = open + 1
    s:sync(function() open = open - 1 end)
  end
  vim.wait(1000, function() return open <= 0 end, 20)
  for _, s in pairs(vim.tbl_values(sessions)) do
    s:stop()
  end
  chat.stop_all()
end

-- Tells the partner what changed, now. `saving` keeps quiet unless there was something to send.
function M.send(s, saving)
  s:sync(function(err)
    if err then return warn(err) end
    http.request(s.partner, 'POST', '/api/listening/send', {}, function(failed, now, status)
      if saving and (status == 409 or status == 404 or status == 405) then return end -- not listening, or an older writer
      if failed then return warn(failed) end
      if now.delivered or not saving then note(now.delivered and 'sent to ' .. s.partner.name or 'nothing new to send to ' .. s.partner.name) end
    end)
  end)
end

function M.session()
  local buf = vim.api.nvim_get_current_buf()
  if sessions[buf] then return sessions[buf] end
  for _, s in pairs(sessions) do
    if s.viewer == buf then return s end -- the window showing a suggested change
  end
end

-- For a statusline, e.g. %{v:lua.require'writer'.status()}
function M.status()
  local s = M.session()
  if not s then return '' end
  local parts = { s.partner.name .. (s.online and '' or ' (offline)') }
  local open = #(s.comments or {})
  if open > 0 then parts[#parts + 1] = open == 1 and '1 comment' or open .. ' comments' end
  if s.offer then parts[#parts + 1] = 'suggested change' end
  return table.concat(parts, ', ')
end

local function show_offer(s)
  if not s.offer then return note 'there is no suggested change' end
  vim.cmd 'diffthis'
  vim.cmd 'vertical rightbelow new'
  local buf = vim.api.nvim_get_current_buf()
  vim.bo[buf].buftype, vim.bo[buf].bufhidden = 'nofile', 'wipe'
  vim.api.nvim_buf_set_lines(buf, 0, -1, false, vim.split((s.offer:gsub('\n$', '')), '\n', { plain = true }))
  vim.bo[buf].filetype, vim.bo[buf].modifiable = vim.bo[s.buf].filetype, false
  vim.wo.winbar = s.partner.name .. "'s suggested change.  :Writer take  or  :Writer drop"
  vim.cmd 'diffthis'
  s.viewer = buf
  vim.api.nvim_create_autocmd('BufWipeout', {
    buffer = buf,
    once = true,
    callback = function()
      s.viewer = nil
      for _, win in ipairs(vim.fn.win_findbuf(s.buf)) do
        vim.api.nvim_win_call(win, function() vim.cmd 'diffoff' end)
      end
    end,
  })
end

local function close_offer(s)
  if s.viewer and vim.api.nvim_buf_is_valid(s.viewer) then vim.api.nvim_buf_delete(s.viewer, { force = true }) end
end

local function report(err) return err and warn(err) end

local function with_text(words, prompt, use)
  if words ~= '' then return use(words) end
  vim.ui.input({ prompt = prompt }, function(answer)
    if answer and vim.trim(answer) ~= '' then use(answer) end
  end)
end

-- Whether changes land in this project's files, now and next time.
local function set_edits(s, on)
  local root = project.root(s.buf)
  local err = project.set_edits(root, on)
  if err then return warn(err) end
  for _, other in pairs(sessions) do
    if project.root(other.buf) == root then
      other.edits = on
      other:sync()
    end
  end
  return true
end

local function listening(s, method, body)
  http.request(s.partner, method, '/api/listening', body, function(err, now)
    if err then return warn(err) end
    if not now.listening then return note(s.partner.name .. ' sees your comments and chat, not your typing') end
    local when = now.every == 'ask' and 'only when you save' or now.every and ('every %d seconds at most'):format(now.every) or 'when you pause'
    note(('%s sees what you type, %s'):format(s.partner.name, when))
  end)
end

-- Each takes (session, words, the command's options). Those in `anywhere` work in a file that isn't shared.
local shared = {
  stop = function(s)
    s:sync(function() s:stop() end)
  end,
  ask = function(s, words, o)
    with_text(words, ('Ask %s: '):format(s.partner.name), function(q) comments.ask(s, o.line1, o.line2, q, report) end)
  end,
  thread = function(s)
    local c = comments.here(s)
    if not c then return note 'no comment on this line' end
    comments.open(s, c)
  end,
  reply = function(s, words)
    local c = comments.here(s)
    if not c then return note 'no comment on this line' end
    with_text(words, 'Reply: ', function(answer) comments.reply(s, c, answer, report) end)
  end,
  resolve = function(s)
    local c = comments.here(s)
    if not c then return note 'no comment on this line' end
    comments.resolve(s, c, report)
  end,
  next = function(s) comments.jump(s, 1) end,
  prev = function(s) comments.jump(s, -1) end,
  diff = show_offer,
  take = function(s)
    close_offer(s)
    s:take()
  end,
  drop = function(s)
    close_offer(s)
    s:drop()
  end,
  edits = function(s, words)
    if words == 'on' or words == 'off' then
      if not set_edits(s, words == 'on') then return end
    end
    note(s.edits and ('%s can change this file'):format(s.partner.name) or ('%s can only suggest changes'):format(s.partner.name))
  end,
  follow = function(s, words)
    if words ~= 'on' and words ~= 'off' then return listening(s, 'GET') end
    listening(s, 'PUT', { listening = words == 'on' })
  end,
  every = function(s, words)
    local seconds = tonumber(words:match '^%d+')
    if words == '' then return listening(s, 'GET') end
    if words ~= 'ask' and words ~= 'default' and not seconds then return warn 'say a number of seconds, or ask' end
    if seconds and (seconds < 5 or seconds > 3600) then return warn 'between 5 seconds and an hour' end
    listening(s, 'PUT', { every = seconds or words })
  end,
  send = function(s) M.send(s) end,
}

-- Lets this file's project be shared with the partners named, and shares the file.
local function share(wanted)
  for _, id in ipairs(wanted) do
    if not partners[id] then return warn(('no partner called "%s" in your setup'):format(id)) end
    local refusal = project.refused(vim.fs.root(0, '.git') or vim.fn.getcwd(), partners[id])
    if refusal then return warn(refusal) end
  end
  local dir, err = project.init(vim.api.nvim_get_current_buf(), wanted)
  if not dir then return warn(err) end
  note(('files under %s can now be shared with %s'):format(dir, table.concat(wanted, ', ')))
  M.start()
  return true
end

-- Gives the buffer a file on disk if it has none, then calls done. A new file goes where you named it, or into the
-- scratch folder when it has no name yet or would sit loose in your home folder.
local function on_disk(buf, done)
  local function save(path)
    local ok, err = pcall(function()
      if path ~= vim.api.nvim_buf_get_name(buf) then vim.api.nvim_buf_set_name(buf, path) end
      vim.cmd 'silent write ++p'
    end)
    if not ok then return warn('could not save the file: ' .. tostring(err):gsub('^.-:%s*', '')) end
    if vim.bo[buf].filetype == '' then vim.cmd 'filetype detect' end
    done()
  end
  local function scratch(name)
    local path = vim.fs.normalize(options.scratch) .. '/' .. name
    if vim.uv.fs_stat(path) then return warn(path .. ' already exists. Pick another name') end
    save(path)
  end
  local name = vim.api.nvim_buf_get_name(buf)
  if name == '' then
    with_text('', 'Name for this file, like hello.py: ', function(answer) scratch(vim.trim(answer)) end)
  elseif vim.uv.fs_stat(name) then
    done()
  elseif project.loose(name) then
    scratch(vim.fs.basename(name))
  else
    save(name)
  end
end

-- Working together: changes land in the file, the chat is open beside it, and you are still in the code.
local function beside(s)
  if not s.edits then set_edits(s, true) end
  local win = vim.api.nvim_get_current_win()
  chat.open(s.partner, warn, function() vim.api.nvim_set_current_win(win) end)
end

-- :Writer by itself. One step from a file, or an empty window, to sharing it with the chat open.
local function begin()
  local buf = vim.api.nvim_get_current_buf()
  local s = M.session()
  if s then
    beside(s)
    return note(M.status())
  end
  if vim.bo[buf].buftype ~= '' then return warn 'go to the window with your file first' end
  if #order == 0 then return warn 'there are no partners in your setup' end
  on_disk(buf, function()
    if project.root(buf) then
      M.start()
      if sessions[buf] then beside(sessions[buf]) end
      return
    end
    local function with(id)
      if id and share { id } and sessions[buf] then beside(sessions[buf]) end
    end
    if #order == 1 then return with(order[1]) end
    vim.ui.select(order, {
      prompt = 'Share files in this project with:',
      format_item = function(id) return ('%s  (%s)'):format(partners[id].name, partners[id].url) end,
    }, with)
  end)
end

local anywhere = {
  start = function(words) M.start(words ~= '' and words or nil) end,
  init = function(words)
    local wanted = vim.split(words, '%s+', { trimempty = true })
    if #wanted == 0 then return warn 'say who this folder may be shared with, for example :Writer init rodin' end
    share(wanted)
  end,
  chat = function(words, o)
    local s = M.session()
    local partner = partners[words] or s and s.partner or #order == 1 and partners[order[1]]
    if not partner then return warn('say who with: ' .. table.concat(order, ', ')) end
    local quote = o.range > 0 and table.concat(vim.api.nvim_buf_get_lines(0, o.line1 - 1, o.line2, false), '\n')
    local place = s and ('%s, line %d'):format(s.path, o.line1)
    chat.open(partner, warn, quote and s and function(c)
      with_text('', ('Ask %s about this: '):format(partner.name), function(q) chat.send(c, ('%s\n(from Neovim: %s)'):format(q, place), quote, report) end)
    end)
  end,
  status = function()
    local line = M.status()
    note(line ~= '' and line or 'this file is not shared')
  end,
}

function M.command(o)
  local name, words = o.args:match '^(%S*)%s*(.*)$'
  if name == '' then return begin() end
  if anywhere[name] then return anywhere[name](words, o) end
  if not shared[name] then return warn(('there is no :Writer %s'):format(name)) end
  local s = M.session()
  if not s then return warn 'this file is not shared. :Writer shares it' end
  shared[name](s, words, o)
end

function M.complete(lead, line)
  local words = vim.split(line, '%s+')
  local first = words[2] or ''
  local from
  if #words <= 2 then
    from = vim.list_extend(vim.tbl_keys(shared), vim.tbl_keys(anywhere))
  elseif first == 'edits' or first == 'follow' then
    from = { 'on', 'off' }
  elseif first == 'every' then
    from = { '30', '60', 'ask', 'default' }
  elseif first == 'start' or first == 'init' or first == 'chat' then
    from = vim.list_extend({}, order)
  end
  local hits = vim.tbl_filter(function(w) return vim.startswith(w, lead) end, from or {})
  table.sort(hits)
  return hits
end

return M
