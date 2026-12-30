// The two sides of a stop, from git and from disk. git is always run with a list of arguments, never a shell.
'use strict';
const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { checkRevision, cleanPath, inside } = require('./logic');

const LARGE = 2 * 1024 * 1024;

function git(repo, args) {
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0' };
  for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[name];
  return new Promise((resolve, reject) => {
    execFile('git', ['-C', repo, ...args], { env, encoding: 'buffer', maxBuffer: LARGE + 1024, timeout: 10000 },
      (error, out) => (error ? reject(error) : resolve(out)));
  });
}

const isBinary = (data) => data.subarray(0, 8000).includes(0);     // git's own test

// The tree a revision stands for. Its name never changes, so what is read through it can be kept.
async function treeOf(repo, revision) {
  checkRevision(revision);
  try {
    return (await git(repo, ['rev-parse', '--verify', '--quiet', `${revision}^{tree}`])).toString().trim();
  } catch {
    throw new Error('git does not know the revision ' + revision.slice(0, 60));
  }
}

// { kind: 'text' | 'binary' | 'large' | 'missing' | 'other', text? } for a file as it was in `tree`.
async function committed(repo, tree, file) {
  const object = `${checkRevision(tree)}:./${cleanPath(file)}`;
  let type;
  try {
    type = (await git(repo, ['cat-file', '-t', object])).toString().trim();
  } catch {
    return { kind: 'missing' };
  }
  if (type !== 'blob') return { kind: 'other' };                   // a folder or a submodule
  if (Number(await git(repo, ['cat-file', '-s', object])) > LARGE) return { kind: 'large' };
  const data = await git(repo, ['show', object]);
  return isBinary(data) ? { kind: 'binary' } : { kind: 'text', text: data.toString('utf8') };
}

// The same for the file as it is now, without its text: the editor opens the file itself.
async function onDisk(repo, file) {
  const full = path.join(repo, cleanPath(file));
  let real;
  try {
    real = await fs.realpath(full);
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return { kind: 'missing' };
    throw error;
  }
  if (!inside(await fs.realpath(repo), real)) throw new Error('the file leads out of the repository');
  const stat = await fs.stat(real);
  if (!stat.isFile()) return { kind: 'other' };
  if (stat.size > LARGE) return { kind: 'large' };
  return isBinary(await fs.readFile(real)) ? { kind: 'binary' } : { kind: 'text' };
}

module.exports = { LARGE, committed, onDisk, treeOf };
