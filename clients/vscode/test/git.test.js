'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { committed, onDisk, treeOf, LARGE } = require('../src/git');

const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'writer-tour-'));
const git = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=Sam', '-c', 'user.email=sam@example.com', ...args]);
const write = (file, data) => fs.writeFileSync(path.join(repo, file), data);

test.before(() => {
  git('init', '-q');
  write('a.txt', 'old\n');
  write('pic.bin', Buffer.from([1, 0, 2]));
  write('big.txt', 'x'.repeat(LARGE + 1));
  fs.mkdirSync(path.join(repo, 'sub'));
  write('sub/b.txt', 'b\n');
  git('add', '-A');
  git('commit', '-qm', 'first');
  write('a.txt', 'new\n');
});
test.after(() => fs.rmSync(repo, { recursive: true, force: true }));

test('reads the old side, and says what it cannot show', async () => {
  const tree = await treeOf(repo, 'HEAD');
  assert.deepStrictEqual(await committed(repo, tree, 'a.txt'), { kind: 'text', text: 'old\n' });
  for (const [file, kind] of [['gone.txt', 'missing'], ['pic.bin', 'binary'], ['big.txt', 'large'], ['sub', 'other']]) {
    assert.strictEqual((await committed(repo, tree, file)).kind, kind, file);
  }
  assert.strictEqual((await committed(path.join(repo, 'sub'), tree, 'b.txt')).text, 'b\n', 'a folder of a repository');
});

test('refuses a bad revision and a path that leaves', async () => {
  await assert.rejects(treeOf(repo, '--all'), /not a git revision/);
  await assert.rejects(treeOf(repo, 'nonesuch'), /does not know/);
  await assert.rejects(committed(repo, 'HEAD', '../x'), /inside the repository/);
  await assert.rejects(onDisk(repo, '/etc/passwd'), /inside the repository/);
  fs.symlinkSync('/etc/hostname', path.join(repo, 'out'));
  await assert.rejects(onDisk(repo, 'out'), /leads out/);
});

test('looks at the file as it is now', async () => {
  for (const [file, kind] of [['a.txt', 'text'], ['gone.txt', 'missing'], ['a.txt/x', 'missing'], ['pic.bin', 'binary'], ['big.txt', 'large'], ['sub', 'other']]) {
    assert.strictEqual((await onDisk(repo, file)).kind, kind, file);
  }
});
