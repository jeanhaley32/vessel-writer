-- Comments beside the lines they are about, and the thread window.
local http = require 'writer.http'
local text = require 'writer.text'

local M = {}
local ns = vim.api.nvim_create_namespace 'writer-comments'
local WIDTH, PREVIEW = 88, 6

local function wrap(str, width)
  local out = {}
  for _, para in ipairs(vim.split(str, '\n', { plain = true })) do
    local line = ''
    for word in para:gmatch '%S+' do
      if line ~= '' and vim.fn.strdisplaywidth(line .. ' ' .. word) > width then
        out[#out + 1], line = line, word
      else
        line = line == '' and word or line .. ' ' .. word
      end
    end
    out[#out + 1] = line
  end
  return out
end

-- The first and last line (from 0) of a comment's text in the buffer: the copy nearest to where it was.
local function find(whole, quote, near)
  local best, from = nil, 1
  while quote and quote ~= '' do
    local a, b = whole:find(quote, from, true)
    if not a then break end
    local _, first = whole:sub(1, a - 1):gsub('\n', '')
    local _, more = whole:sub(a, b):gsub('\n$', ''):gsub('\n', '')
    if not best or math.abs(first - near) < math.abs(best[1] - near) then best = { first, first + more } end
    from = a + 1
  end
  return best
end

local function marks(buf)
  local at = {}
  for _, m in ipairs(vim.api.nvim_buf_get_extmarks(buf, ns, 0, -1, { details = true })) do
    at[m[1]] = { m[2], m[4].end_row or m[2] }
  end
  return at
end

local function name(s, author) return author == 'jean' and 'You' or s.partner.name end

function M.render(s)
  if not vim.api.nvim_buf_is_loaded(s.buf) then return end
  local was, old, whole = marks(s.buf), s.marks or {}, text.get(s.buf)
  local last = vim.api.nvim_buf_line_count(s.buf) - 1
  vim.api.nvim_buf_clear_namespace(s.buf, ns, 0, -1)
  s.marks = {}
  for _, c in ipairs(s.comments or {}) do
    local before = old[c.id] and was[old[c.id]]
    local near = before and before[1] or (c.line or 1) - 1
    local span = find(whole, c.quote, near)
    local moved = c.quote and not span
    span = span or before or { near, near }
    local first, final = math.min(span[1], last), math.min(span[2], last)
    local body = wrap(c.text, WIDTH)
    local below = { { { '  ╭ ', 'WriterBorder' }, { name(s, c.author), 'WriterName' }, { moved and '  (this code has changed)' or '', 'WriterBorder' } } }
    for i = 1, math.min(#body, PREVIEW) do
      below[#below + 1] = { { '  │ ', 'WriterBorder' }, { body[i], 'WriterText' } }
    end
    local extra = {}
    if #body > PREVIEW then extra[#extra + 1] = ('%d more lines'):format(#body - PREVIEW) end
    local replies = #(c.replies or {})
    if replies > 0 then extra[#extra + 1] = replies == 1 and '1 reply' or replies .. ' replies' end
    below[#below + 1] = { { '  ╰ ' .. table.concat(extra, ', '), 'WriterBorder' } }
    s.marks[c.id] = vim.api.nvim_buf_set_extmark(s.buf, ns, first, 0, { end_row = final, sign_text = '▌', sign_hl_group = 'WriterName' })
    -- The text hangs below the last line it is about, on a mark of its own.
    vim.api.nvim_buf_set_extmark(s.buf, ns, final, 0, { virt_lines = below })
  end
end

function M.refresh(s, done)
  s.asked = (s.asked or 0) + 1
  local mine = s.asked
  http.request(s.partner, 'GET', '/api/comments?path=' .. http.encode(s.path), nil, function(err, data)
    if s.stopped or err then return done and done(err) end
    if mine < (s.drawn or 0) then return done and done() end -- a later question was answered first
    s.drawn = mine
    local known = {}
    for _, c in ipairs(s.comments or {}) do
      known[c.id] = true
    end
    local first_time = s.comments == nil
    s.comments = data.comments
    M.render(s)
    for _, c in ipairs(first_time and {} or s.comments) do
      if not known[c.id] and c.author ~= 'jean' then s.on.note(('%s commented on line %d'):format(s.partner.name, M.line(s, c))) end
    end
    if s.thread then s.thread.draw() end
    s.on.change()
    if done then done() end
  end)
end

function M.clear(s)
  if vim.api.nvim_buf_is_valid(s.buf) then vim.api.nvim_buf_clear_namespace(s.buf, ns, 0, -1) end
end

local function span(s, c) return s.marks and marks(s.buf)[s.marks[c.id]] or { (c.line or 1) - 1, (c.line or 1) - 1 } end

function M.line(s, c) return span(s, c)[1] + 1 end

function M.here(s)
  local row = vim.api.nvim_win_get_cursor(0)[1] - 1
  local best
  for _, c in ipairs(s.comments or {}) do
    local at = span(s, c)
    if row >= at[1] and row <= at[2] and (not best or at[1] >= span(s, best)[1]) then best = c end
  end
  return best
end

function M.jump(s, step)
  local row = vim.api.nvim_win_get_cursor(0)[1]
  local rows = vim.tbl_map(function(c) return M.line(s, c) end, s.comments or {})
  table.sort(rows, function(a, b) return step > 0 and a < b or step < 0 and a > b end)
  for _, r in ipairs(rows) do
    if (r - row) * step > 0 then return vim.api.nvim_win_set_cursor(0, { r, 0 }) end
  end
  if rows[1] then vim.api.nvim_win_set_cursor(0, { rows[1], 0 }) end
end

-- Asks about lines first..last. The file goes up first, so the words being asked about are in writer's copy.
function M.ask(s, first, last, question, done)
  local quote = table.concat(vim.api.nvim_buf_get_lines(s.buf, first - 1, last, false), '\n')
  s:sync(function(err)
    if err then return done(err) end
    local body = { path = s.path, author = 'jean', text = question, line = first, kind = 'question' }
    if vim.trim(quote) ~= '' then body.quote = quote end
    http.request(s.partner, 'POST', '/api/comments', body, function(failed)
      if failed then return done(failed) end
      M.refresh(s, done)
    end)
  end)
end

function M.reply(s, c, answer, done)
  http.request(s.partner, 'POST', '/api/comments/reply', { path = s.path, id = c.id, author = 'jean', text = answer }, function(err)
    if err then return done(err) end
    M.refresh(s, done)
  end)
end

function M.resolve(s, c, done)
  http.request(s.partner, 'POST', '/api/comments/resolve', { path = s.path, id = c.id }, function(err)
    if err then return done(err) end
    M.refresh(s, done)
  end)
end

local function find_by_id(s, id)
  for _, c in ipairs(s.comments or {}) do
    if c.id == id then return c end
  end
end

-- The whole conversation in a window: r replies, x resolves, q closes.
function M.open(s, c)
  local buf = vim.api.nvim_create_buf(false, true)
  vim.bo[buf].bufhidden, vim.bo[buf].filetype = 'wipe', 'markdown'
  local id = c.id
  local win = vim.api.nvim_open_win(buf, true, {
    relative = 'cursor',
    row = 1,
    col = 0,
    width = math.min(WIDTH, vim.o.columns - 4),
    height = 10,
    border = 'rounded',
    title = ' r reply   x resolve   q close ',
    style = 'minimal',
  })
  vim.wo[win].wrap, vim.wo[win].linebreak = true, true
  local function close()
    s.thread = nil
    if vim.api.nvim_win_is_valid(win) then vim.api.nvim_win_close(win, true) end
  end
  local function draw()
    local now = find_by_id(s, id)
    if not now or not vim.api.nvim_buf_is_valid(buf) then return close() end
    local lines = { '**' .. name(s, now.author) .. '**' }
    vim.list_extend(lines, vim.split(now.text, '\n', { plain = true }))
    for _, r in ipairs(now.replies or {}) do
      vim.list_extend(lines, { '', '**' .. name(s, r.author) .. '**' })
      vim.list_extend(lines, vim.split(r.text, '\n', { plain = true }))
    end
    vim.bo[buf].modifiable = true
    vim.api.nvim_buf_set_lines(buf, 0, -1, false, lines)
    vim.bo[buf].modifiable = false
    vim.api.nvim_win_set_height(win, math.min(#lines + 1, math.floor(vim.o.lines * 0.6)))
  end
  local function report(err) return err and s.on.note(err) end
  local function map(key, fn) vim.keymap.set('n', key, fn, { buffer = buf, nowait = true }) end
  map('q', close)
  map('<Esc>', close)
  map('x', function() M.resolve(s, { id = id }, report) end)
  map('r', function()
    vim.ui.input({ prompt = 'Reply: ' }, function(answer)
      if answer and vim.trim(answer) ~= '' then M.reply(s, { id = id }, answer, report) end
    end)
  end)
  vim.api.nvim_create_autocmd('BufWipeout', { buffer = buf, once = true, callback = function() s.thread = nil end })
  s.thread = { draw = draw }
  draw()
end

return M
