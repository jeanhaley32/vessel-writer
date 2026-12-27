if vim.g.loaded_writer or vim.fn.has 'nvim-0.10' == 0 then return end
vim.g.loaded_writer = true
vim.api.nvim_create_user_command('Writer', function(o) require('writer').command(o) end, {
  nargs = '*',
  range = true,
  desc = 'Share this file with a writer',
  complete = function(lead, line) return require('writer').complete(lead, line) end,
})
