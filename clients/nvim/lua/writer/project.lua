-- Which files may be shared, and with whom. A folder shares nothing until it has a .writer.json that you trust.
local M = {}

M.FILE = '.writer.json'
M.MAX_BYTES = 512 * 1024

local PRIVATE = {
  '^%.env',
  '%.pem$',
  '%.key$',
  '%.p12$',
  '%.pfx$',
  '%.kdbx$',
  '%.tfstate',
  '^id_%w+$',
  '^%.netrc$',
  '^%.npmrc$',
  '^credentials',
  'secret',
  '^kubeconfig',
  '^%.writer%.json$',
}

function M.private(path)
  local name = vim.fs.basename(path):lower()
  for _, pattern in ipairs(PRIVATE) do
    if name:find(pattern) then return true end
  end
  return false
end

local function real(path) return path and vim.uv.fs_realpath(path) end

-- Reads the project's settings. The first time a .writer.json is seen, or whenever it has changed, Neovim asks
-- whether to trust it, so a repository you clone cannot start sharing itself.
function M.read(root)
  local path = root .. '/' .. M.FILE
  local text = vim.secure.read(path)
  if type(text) ~= 'string' then return nil, M.FILE .. ' is not trusted' end
  local ok, config = pcall(vim.json.decode, text)
  if not ok or type(config) ~= 'table' or not vim.islist(config.partners) then return nil, M.FILE .. ' needs a list called "partners"' end
  return config
end

function M.root(buf) return real(vim.fs.root(buf, M.FILE)) end

-- Why a partner may not have this project, or nil. `never` in their setup lists words, such as an employer's name:
-- a repository with one of them in any remote's address is refused, whatever .writer.json says.
function M.refused(root, partner)
  local remotes = vim.system({ 'git', 'config', '--get-regexp', '^remote\\..*url$' }, { cwd = root, text = true }):wait().stdout or ''
  for _, word in ipairs(partner.never or {}) do
    if remotes:lower():find(word:lower(), 1, true) then return ('this repository belongs to %s, which %s must not get'):format(word, partner.name) end
  end
end

-- Where a buffer's file lives in writer, or nil and why it may not be shared.
function M.locate(buf)
  if vim.bo[buf].buftype ~= '' then return nil, 'this is not a file' end
  local file = real(vim.api.nvim_buf_get_name(buf))
  if not file then return nil, 'save the file once first' end
  local root = M.root(buf)
  if not root then return nil, ('no %s here: run :Writer init <partner> first'):format(M.FILE) end
  if file:sub(1, #root + 1) ~= root .. '/' then return nil, 'the file is a link to somewhere outside this project' end
  local rel = file:sub(#root + 2)
  if M.private(file) then return nil, vim.fs.basename(file):lower() .. ' looks private, so it stays here' end
  if vim.fn.getfsize(file) > M.MAX_BYTES then return nil, 'the file is over 512 KB' end
  local ignored = vim.system({ 'git', 'check-ignore', '-q', '--', file }, { cwd = root }):wait()
  if ignored.code == 0 then return nil, 'git ignores this file, so it stays here' end
  return { root = root, path = ('code/%s/%s'):format(vim.fs.basename(root), rel) }
end

local function within(path, dir) return vim.startswith(path .. '/', (dir:gsub('/*$', '/'))) end

-- Whether sharing this folder would share the whole home folder.
local function too_wide(dir) return within(real(vim.uv.os_homedir()) or vim.uv.os_homedir(), dir) end

-- The folder a file's project is in: its git repository, else the current folder if the file is in it, else its own.
local function folder(file)
  local repo = real(vim.fs.root(file, '.git'))
  if repo and not too_wide(repo) then return repo end
  local here = real(vim.fn.getcwd())
  if here and within(file, here) and not too_wide(here) then return here end
  return vim.fs.dirname(file)
end

-- Writes a project's settings and trusts them, since they came from you.
local function save(dir, config)
  local path = dir .. '/' .. M.FILE
  local file, err = io.open(path, 'w')
  if not file then return err end
  file:write(('{\n  "partners": %s,\n  "edits": %s\n}\n'):format(vim.json.encode(config.partners), config.edits))
  file:close()
  local buf = vim.fn.bufadd(path) -- before 0.12, only a buffer can be trusted
  vim.fn.bufload(buf)
  vim.api.nvim_buf_call(buf, function() vim.cmd 'silent edit!' end)
  vim.secure.trust { action = 'allow', bufnr = buf }
  vim.api.nvim_buf_delete(buf, { force = true })
end

-- Remembers whether a partner's changes land in this project's files or wait to be taken.
function M.set_edits(root, edits)
  local config, err = M.read(root)
  if not config then return err end
  return save(root, { partners = config.partners, edits = edits })
end

-- Whether a file at this path, there or not yet, would have to share the whole home folder.
function M.loose(path) return too_wide(vim.fs.root(path, '.git') or folder(path)) end

-- Makes a file's project shareable with the given partners, and keeps the settings out of its repository.
function M.init(buf, partners)
  local name = vim.api.nvim_buf_get_name(buf)
  local file = vim.bo[buf].buftype == '' and name ~= '' and real(name)
  if not file then return nil, 'save the file first, for example :w ++p ~/projects/try/hello.py' end
  local dir = folder(file)
  if too_wide(dir) then return nil, 'that would share everything in your home folder. Save the file in a folder of its own first' end
  if vim.uv.fs_stat(dir .. '/' .. M.FILE) then return nil, M.FILE .. ' already exists' end
  local err = save(dir, { partners = partners, edits = true })
  if err then return nil, err end
  local git = vim.system({ 'git', 'rev-parse', '--git-path', 'info/exclude' }, { cwd = dir, text = true }):wait()
  if git.code == 0 then
    local exclude = vim.trim(git.stdout)
    exclude = exclude:match '^/' and exclude or dir .. '/' .. exclude
    vim.fn.mkdir(vim.fs.dirname(exclude), 'p')
    vim.fn.writefile({ M.FILE }, exclude, 'a')
  end
  return dir
end

return M
