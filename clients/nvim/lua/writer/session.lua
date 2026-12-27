-- One shared buffer. The file on disk is the real one; writer holds a live copy while the buffer is open.
--
-- `common` is the text both sides last agreed on. What you type goes up as an edit of it, and writer merges that
-- with whatever your partner wrote meanwhile. What comes back goes into the buffer when the project allows edits.
-- Otherwise it waits in `offer` until you take it or drop it.
local http = require 'writer.http'
local text = require 'writer.text'

local TYPING_MS, SIGNAL_MS, RETRY_MS = 150, 30, 3000

local Session = {}
Session.__index = Session

local function cache_file(self)
  local dir = vim.fn.stdpath 'state' .. '/writer/last'
  vim.fn.mkdir(dir, 'p', '0700')
  return dir .. '/' .. vim.fn.sha256(self.partner.url .. '\n' .. self.path)
end

local function remember(self)
  local file = self.common and io.open(cache_file(self), 'w')
  if not file then return end
  file:write(self.common)
  file:close()
end

local function recall(self)
  local file = io.open(cache_file(self))
  if not file then return end
  local found = file:read '*a'
  file:close()
  return found
end

-- on = { change(), applied(), stopped(why), note(message) }
function Session.new(buf, partner, path, edits, on)
  local self = setmetatable({ buf = buf, partner = partner, path = path, edits = edits, on = on, online = false }, Session)
  self.timer = vim.uv.new_timer()
  self:open()
  return self
end

function Session:url(collab) return '/api/doc?path=' .. http.encode(self.path) .. (collab and '&collab=1' or '') end

function Session:open()
  http.request(self.partner, 'GET', self:url(), nil, function(err, doc, status)
    if self.stopped then return end
    if err and status ~= 404 then return self:stop(err) end
    local mine = text.get(self.buf)
    if doc and status ~= 404 and doc.content ~= mine then
      -- Changed on either side while it was closed. With the last shared text known, the two are merged.
      self.common = recall(self)
      if not self.common then self.on.note 'writer had another copy of this file. Yours replaced it; the old one is in its history.' end
    end
    if doc and status ~= 404 and doc.content == mine then self.common = mine end
    self:follow()
    self:sync()
  end)
end

function Session:follow()
  vim.api.nvim_buf_attach(self.buf, false, {
    on_lines = function()
      if self.stopped then return true end
      if not self.applying then self:later(TYPING_MS) end
    end,
    on_reload = function() self:later(TYPING_MS) end,
    on_detach = function()
      vim.schedule(function() self:stop() end)
    end,
  })
  self.stream = http.stream(self.partner, '/api/ysync?v=2&path=' .. http.encode(self.path), function(event)
    -- 'a:' is a cursor moving and 's:' names the session. Anything else means the text changed.
    if not event.data:match '^[as]:' then self:later(SIGNAL_MS) end
  end, function(up)
    self.online = up
    self.on.change()
    if up then self:later(SIGNAL_MS) end
  end)
end

function Session:later(ms)
  if self.stopped then return end
  self.timer:stop()
  self.timer:start(ms, 0, vim.schedule_wrap(function() self:sync() end))
end

function Session:finish(err)
  self.busy = false
  local waiting = self.waiting or {}
  if err then
    if self.error ~= err then self.on.note(err) end
    self.error = err
    self:later(RETRY_MS)
  elseif self.again then
    return self:sync()
  else
    self.error = nil
  end
  self.waiting = nil
  for _, done in ipairs(waiting) do
    done(err)
  end
  self.on.change()
end

-- Sends what you typed, then fetches the result. done(err) runs once writer has the buffer's text.
function Session:sync(done)
  if self.stopped then return end
  if done then
    self.waiting = self.waiting or {}
    table.insert(self.waiting, done)
  end
  if self.busy then
    self.again = true
    return
  end
  self.busy, self.again = true, false
  local mine = text.get(self.buf)
  if mine == self.common then return self:fetch() end
  -- A resend after a lost answer carries the same name, so writer doesn't merge the same typing twice.
  self.write_id = self.write_id or vim.fn.sha256(tostring(vim.uv.hrtime()) .. self.path):sub(1, 32)
  local body = { path = self.path, content = mine, external = true, exact = true, base = self.common, write_id = self.write_id }
  http.request(self.partner, 'PUT', '/api/doc', body, function(err)
    if self.stopped then return end
    if err then return self:finish(err) end
    self.common, self.write_id = mine, nil
    self:fetch()
  end)
end

function Session:fetch()
  http.request(self.partner, 'GET', self:url(true), nil, function(err, doc, status)
    if self.stopped then return end
    if status == 404 then return self:stop 'this file was deleted in writer' end
    if err then return self:finish(err) end
    self:receive(doc.content)
    self:finish()
  end)
end

function Session:receive(theirs)
  if theirs == self.common then
    self.offer = nil
  elseif not self.edits then
    self.offer = theirs
  elseif text.get(self.buf) ~= self.common or vim.fn.pumvisible() == 1 or not vim.bo[self.buf].modifiable then
    self:later(TYPING_MS) -- you typed while it was on its way, or a menu is open: go round again
  else
    self:put(theirs)
  end
end

function Session:put(theirs)
  self.applying = true
  local ok, err = pcall(text.apply, self.buf, theirs)
  self.applying = false
  if not ok then return self.on.note('could not change the buffer: ' .. err) end
  self.common, self.offer = theirs, nil
  self.on.applied()
end

function Session:take()
  self:sync(function(err)
    if err or not self.offer then return self.on.note(err or 'there is no suggested change') end
    if text.get(self.buf) ~= self.common then return self.on.note 'the file changed just now, try again' end
    self:put(self.offer)
    self.on.change()
  end)
end

function Session:drop()
  self:sync(function(err)
    if err or not self.offer then return self.on.note(err or 'there is no suggested change') end
    local body = { path = self.path, content = self.common, external = true, exact = true, base = self.offer }
    http.request(self.partner, 'PUT', '/api/doc', body, function(failed)
      if failed then return self.on.note(failed) end
      self:later(0)
    end)
  end)
end

function Session:stop(why)
  if self.stopped then return end
  self.stopped = true
  self.timer:stop()
  self.timer:close()
  if self.stream then self.stream.stop() end
  remember(self)
  self.on.stopped(why)
end

return Session
