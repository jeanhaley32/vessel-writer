-- Talks to a writer through curl. Bodies go in on stdin, so nothing typed or secret shows in a process list.
local M = {}

local RETRY_MS = { 1000, 2000, 5000, 10000, 30000 }

local function state_file(partner, kind)
  local dir = vim.fn.stdpath 'state' .. '/writer'
  vim.fn.mkdir(dir, 'p', '0700')
  return ('%s/%s.%s'):format(dir, (partner.id:gsub('[^%w_-]', '_')), kind)
end

local function curl(partner, ...)
  local jar = state_file(partner, 'cookies')
  return { 'curl', '-sS', '--proto', '=http,https', '--connect-timeout', '10', '-b', jar, '-c', jar, ... }
end

function M.encode(text)
  return (text:gsub('[^%w%-_%.~/]', function(c) return ('%%%02X'):format(c:byte()) end))
end

local function login(partner, done)
  local file = partner.token_file and io.open(vim.fs.normalize(partner.token_file))
  if not file then return done 'this writer wants a login: set token_file for it' end
  local token = vim.trim(file:read '*a')
  file:close()
  local cmd = curl(
    partner,
    '--max-time',
    '15',
    '-o',
    '/dev/null',
    '-w',
    '%{http_code}',
    '-H',
    'Content-Type: application/json',
    '--data-binary',
    '@-',
    partner.url .. '/api/login'
  )
  vim.system(
    cmd,
    { stdin = vim.json.encode { token = token }, text = true },
    vim.schedule_wrap(function(out)
      vim.uv.fs_chmod(state_file(partner, 'cookies'), 384) -- 0600
      done(out.stdout ~= '200' and 'the writer did not accept the token' or nil)
    end)
  )
end

-- done(err, body, status). A JSON answer is decoded. Runs done on the main loop.
function M.request(partner, method, path, body, done, retried)
  local url = path:match '^https?://' and path or partner.url .. path
  local cmd = curl(partner, '--max-time', '20', '-X', method, '-w', '\n%{http_code}')
  if body then vim.list_extend(cmd, { '-H', 'Content-Type: application/json', '--data-binary', '@-' }) end
  cmd[#cmd + 1] = url
  vim.system(
    cmd,
    { stdin = body and vim.json.encode(body) or nil },
    vim.schedule_wrap(function(out)
      if out.code ~= 0 then return done(vim.trim(out.stderr or 'curl failed'), nil, 0) end
      local text, status = out.stdout:match '^(.*)\n(%d+)$'
      status = tonumber(status) or 0
      if status == 401 and not retried then
        return login(partner, function(err)
          if err then return done(err, nil, 401) end
          M.request(partner, method, path, body, done, true)
        end)
      end
      local ok, data = pcall(vim.json.decode, text, { luanil = { object = true, array = true } })
      data = ok and data or text
      if status >= 200 and status < 300 then return done(nil, data, status) end
      local why = type(data) == 'table' and data.detail or nil
      done(type(why) == 'string' and why or ('the writer answered %d'):format(status), data, status)
    end)
  )
end

-- Follows a server-sent event stream until stop() is called, reconnecting when it drops.
-- path may be a function, for a stream that resumes from where it got to.
function M.stream(partner, path, on_event, on_state)
  local self = { failures = 0, stopped = false }

  local function connect()
    if self.stopped then return end
    local at = type(path) == 'function' and path() or path
    local url = at:match '^https?://' and at or partner.url .. at
    local pending, event, up = '', {}, false
    -- Every stream sends a comment at least every 25 seconds, so a minute of nothing is a dead connection.
    local cmd = curl(partner, '-N', '-f', '--speed-limit', '1', '--speed-time', '60', '-H', 'Accept: text/event-stream', url)
    local function line(text)
      if not up then
        up, self.failures = true, 0
        on_state(true)
      end
      if text == '' then
        if event.data then on_event(event) end
        event = {}
        return
      end
      local key, value = text:match '^(%w+): ?(.*)$'
      if key == 'data' and event.data then
        event.data = event.data .. '\n' .. value
      elseif key then
        event[key] = value
      end
    end
    self.process = vim.system(
      cmd,
      {
        stdout = vim.schedule_wrap(function(_, chunk)
          if self.stopped or not chunk then return end
          pending = pending .. chunk
          for text in pending:gmatch '([^\n]*)\n' do
            line((text:gsub('\r$', '')))
          end
          pending = pending:match '[^\n]*$'
        end),
      },
      vim.schedule_wrap(function()
        if self.stopped then return end
        on_state(false)
        self.failures = math.min(self.failures + 1, #RETRY_MS)
        vim.defer_fn(connect, RETRY_MS[self.failures])
      end)
    )
  end

  function self.stop()
    self.stopped = true
    if self.process then self.process:kill 'sigterm' end
  end

  connect()
  return self
end

return M
