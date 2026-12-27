-- The writer's chat in a split: what was said on top, a line to type in below.
local http = require 'writer.http'

local M = {}
local chats = {}

-- The page names the relay its chat uses, as a path on the same host or a full address.
local function find_relay(partner, done)
  if partner.chat then return done(nil, partner.chat) end
  http.request(partner, 'GET', '/', nil, function(err, page)
    if err then return done(err) end
    local relay = type(page) == 'string' and page:match '"relay":%s*"([^"]+)"'
    if not relay then return done(partner.name .. "'s writer has no chat") end
    relay = relay:gsub('\\/', '/')
    if relay:sub(1, 1) == '/' then relay = partner.url:match '^https?://[^/]+' .. relay end
    done(nil, relay)
  end)
end

local function say(chat, who, words)
  local buf = chat.log
  if not vim.api.nvim_buf_is_valid(buf) then return end
  local lines = { '**' .. who .. '**  ' .. os.date '%H:%M' }
  vim.list_extend(lines, vim.split(words, '\n', { plain = true }))
  lines[#lines + 1] = ''
  local empty = vim.api.nvim_buf_line_count(buf) == 1 and vim.api.nvim_buf_get_lines(buf, 0, 1, false)[1] == ''
  vim.bo[buf].modifiable = true
  vim.api.nvim_buf_set_lines(buf, empty and 0 or -1, -1, false, lines)
  vim.bo[buf].modifiable = false
  for _, win in ipairs(vim.fn.win_findbuf(buf)) do
    vim.api.nvim_win_set_cursor(win, { vim.api.nvim_buf_line_count(buf), 0 })
  end
end

local function receive(chat, event)
  if event.event == 'at' then
    chat.seen = math.max(chat.seen, tonumber(event.data) or 0)
    return
  end
  local id = tonumber(event.id) or 0
  if id ~= 0 and id <= chat.seen then return end
  chat.seen = math.max(chat.seen, id)
  local ok, message = pcall(vim.json.decode, event.data)
  say(chat, chat.partner.name, ok and type(message) == 'table' and message.text or event.data)
end

local function start(partner, relay)
  local chat = { partner = partner, relay = relay, seen = 0, log = vim.api.nvim_create_buf(false, true), entry = vim.api.nvim_create_buf(false, true) }
  vim.api.nvim_buf_set_name(chat.log, 'writer-chat://' .. partner.id)
  vim.api.nvim_buf_set_name(chat.entry, 'writer-chat://' .. partner.id .. '/say')
  vim.bo[chat.log].filetype, vim.bo[chat.log].modifiable = 'markdown', false
  chat.stream = http.stream(
    partner,
    function() return relay .. '/stream' .. (chat.seen > 0 and '?after=' .. chat.seen or '') end,
    function(event) receive(chat, event) end,
    function(up)
      if chat.up == false or not up then say(chat, 'writer', up and 'Connected again.' or 'Lost the connection. Trying again.') end
      chat.up = up
    end
  )
  local function send()
    local words = vim.trim(table.concat(vim.api.nvim_buf_get_lines(chat.entry, 0, -1, false), '\n'))
    if words == '' then return end
    M.send(chat, words, nil, function(err)
      if err then return say(chat, 'writer', 'Not sent: ' .. err) end
      vim.api.nvim_buf_set_lines(chat.entry, 0, -1, false, {})
    end)
  end
  vim.keymap.set('n', '<CR>', send, { buffer = chat.entry })
  vim.keymap.set({ 'n', 'i' }, '<C-s>', send, { buffer = chat.entry })
  return chat
end

function M.send(chat, words, quote, done)
  local id = vim.fn.sha256(tostring(vim.uv.hrtime()) .. words):sub(1, 32)
  http.request(chat.partner, 'POST', chat.relay .. '/send', { text = words, quote = quote, id = id }, function(err)
    if not err then say(chat, 'You', words) end
    done(err)
  end)
end

local function show(chat)
  if #vim.fn.win_findbuf(chat.log) == 0 then
    vim.cmd 'botright vsplit'
    vim.api.nvim_win_set_buf(0, chat.log)
    vim.api.nvim_win_set_width(0, math.max(40, math.floor(vim.o.columns * 0.35)))
    vim.wo.wrap, vim.wo.linebreak, vim.wo.number, vim.wo.relativenumber, vim.wo.signcolumn = true, true, false, false, 'no'
  end
  local typing = vim.fn.win_findbuf(chat.entry)[1]
  if not typing then
    vim.api.nvim_set_current_win(vim.fn.win_findbuf(chat.log)[1])
    vim.cmd 'belowright 4split'
    vim.api.nvim_win_set_buf(0, chat.entry)
    vim.wo.winbar, vim.wo.number, vim.wo.relativenumber = 'Ctrl-S sends', false, false
    vim.wo.winfixheight, vim.wo.wrap, vim.wo.linebreak = true, true, true
  else
    vim.api.nvim_set_current_win(typing)
  end
end

function M.open(partner, note, done)
  if chats[partner.id] then
    show(chats[partner.id])
    return done and done(chats[partner.id])
  end
  find_relay(partner, function(err, relay)
    if err then return note(err) end
    chats[partner.id] = chats[partner.id] or start(partner, relay)
    show(chats[partner.id])
    if done then done(chats[partner.id]) end
  end)
end

function M.stop_all()
  for _, chat in pairs(chats) do
    chat.stream.stop()
  end
end

return M
