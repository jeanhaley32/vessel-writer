-- Tells the partner which version of a repository you are on, so they can get the rest of it from where it is hosted:
-- the remote, the branch, the last commit that is there, and what you have changed since. It is written to
-- code/<project>/git-state.txt in writer.
local http = require 'writer.http'
local project = require 'writer.project'

local M = {}
local MAX_DIFF = 200 * 1024
local told = {} -- partner and project -> what was last sent

-- Runs git commands one after the other without holding up the editor. each(outputs) gets their trimmed output.
local function git(root, commands, each)
  local out = {}
  local function step(i)
    if not commands[i] then
      return vim.schedule(function() each(out) end)
    end
    local cmd = type(commands[i]) == 'function' and commands[i](out) or commands[i]
    if not cmd then
      out[i] = ''
      return step(i + 1)
    end
    vim.system(vim.list_extend({ 'git', '-c', 'core.quotepath=off' }, cmd), { cwd = root }, function(r)
      out[i] = r.code == 0 and (r.stdout:gsub('%s+$', '')) or ''
      step(i + 1)
    end)
  end
  step(1)
end

-- A remote's address without any user name or token in it.
function M.clean_url(url) return (url:gsub('^(%a[%w+.-]*://)[^/@]*@', '%1')) end

local function shareable(names)
  local kept, held = {}, 0
  for name in names:gmatch '[^%z]+' do
    if project.private(name) then
      held = held + 1
    else
      kept[#kept + 1] = name
    end
  end
  return kept, held
end

function M.describe(root, done)
  local kept, held = {}, 0
  git(root, {
    { 'config', '--get', 'remote.origin.url' },
    { 'rev-parse', '--abbrev-ref', 'HEAD' },
    { 'rev-parse', 'HEAD' },
    { 'for-each-ref', '--count=1', '--format=%(refname)', 'refs/remotes' },
  }, function(out)
    if out[3] == '' then return end -- not a repository, or one with no commits yet
    M.base(root, out[4] ~= '', function(base)
      git(root, {
        { 'diff', '--name-only', '-z', '--no-renames', base },
        function(o)
          kept, held = shareable(o[1])
          return #kept > 0
            and vim.list_extend(
              { 'diff', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', '--binary', base, '--' },
              vim.tbl_map(function(n) return ':(top,literal)' .. n end, kept)
            )
        end,
        { 'ls-files', '--others', '--exclude-standard', '-z' },
      }, function(o)
        local new, hidden = shareable(o[3])
        local lines = {
          'remote: ' .. (out[1] ~= '' and M.clean_url(out[1]) or 'none'),
          'branch: ' .. out[2],
          'commit: ' .. out[3],
          'base: ' .. (out[4] ~= '' and base or 'none'),
          'new files: ' .. (#new > 0 and table.concat(new, ', ') or 'none'),
        }
        if held + hidden > 0 then lines[#lines + 1] = ('held back: %d that look private'):format(held + hidden) end
        local diff = o[2]
        if #diff > MAX_DIFF then
          lines[#lines + 1] = ('changes since base: %d KB, too long to send. Files: %s'):format(#diff / 1024, table.concat(kept, ', '))
          diff = ''
        end
        done(table.concat(lines, '\n') .. '\n\n' .. (diff ~= '' and diff .. '\n' or ''))
      end)
    end)
  end)
end

function M.base(root, has_remote, done)
  if not has_remote then
    return git(root, { { 'rev-parse', 'HEAD' } }, function(o) done(o[1]) end)
  end
  git(root, {
    { 'rev-list', '--first-parent', 'HEAD', '--not', '--remotes' },
    function(o)
      local oldest = o[1]:match '([^\n]+)$'
      return oldest and { 'rev-parse', '--verify', oldest .. '^' } or { 'rev-parse', 'HEAD' }
    end,
  }, function(o) done(o[2]) end)
end

-- Sends the state if it has changed since last time.
function M.tell(partner, root)
  if not vim.uv.fs_stat(root .. '/.git') then return end
  M.describe(root, function(state)
    local path = ('code/%s/git-state.txt'):format(vim.fs.basename(root))
    local key = partner.id .. '\n' .. path
    if told[key] == state then return end
    -- `author` keeps it out of what your partner is told about your typing: they look when they need it.
    http.request(partner, 'PUT', '/api/doc', { path = path, content = state, external = true, author = 'assistant' }, function(err)
      if not err then told[key] = state end
    end)
  end)
end

return M
