-- Buffer text as writer stores it, and changes put into a buffer as one undo step.
local M = {}

local diff = vim.text and vim.text.diff or vim.diff

function M.get(buf)
  local text = table.concat(vim.api.nvim_buf_get_lines(buf, 0, -1, false), '\n')
  return vim.bo[buf].endofline and text .. '\n' or text
end

local function lines_of(text) return vim.split((text:gsub('\n$', '')), '\n', { plain = true }) end

-- Replaces only the part of a line that differs, so the cursor and the marks on the rest of it stay put.
local function set_line(buf, row, old, new)
  local head = 0
  while head < #old and head < #new and old:byte(head + 1) == new:byte(head + 1) do
    head = head + 1
  end
  local tail = 0
  while tail < #old - head and tail < #new - head and old:byte(#old - tail) == new:byte(#new - tail) do
    tail = tail + 1
  end
  if head == #old and head == #new then return end
  vim.api.nvim_buf_set_text(buf, row, head, row, #old - tail, { new:sub(head + 1, #new - tail) })
end

local function break_undo(buf)
  vim.api.nvim_buf_call(buf, function() vim.cmd 'let &l:undolevels = &l:undolevels' end)
end

function M.apply(buf, text)
  local old, new = lines_of(M.get(buf)), lines_of(text)
  local hunks = diff(table.concat(old, '\n') .. '\n', table.concat(new, '\n') .. '\n', { result_type = 'indices' })
  break_undo(buf)
  for i = #hunks, 1, -1 do
    local a, na, b, nb = unpack(hunks[i])
    if na == nb then
      for k = na - 1, 0, -1 do
        set_line(buf, a + k - 1, old[a + k], new[b + k])
      end
    else
      local from = na == 0 and a or a - 1 -- an insertion's index is the line it comes after
      vim.api.nvim_buf_set_lines(buf, from, from + na, false, vim.list_slice(new, b, b + nb - 1))
    end
  end
  local eol = text:sub(-1) == '\n'
  if vim.bo[buf].endofline ~= eol then vim.bo[buf].endofline = eol end
  break_undo(buf)
end

return M
