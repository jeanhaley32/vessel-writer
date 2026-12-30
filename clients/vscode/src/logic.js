// What the extension decides, apart from the vscode API.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

// A stop's file as a plain path inside the repository, or an error.
function cleanPath(file) {
  if (typeof file !== 'string' || !file || file.includes('\0')) throw new Error('the stop names no file');
  const clean = path.posix.normalize(file);
  if (path.posix.isAbsolute(clean) || clean === '.' || clean === '..' || clean.startsWith('../') || clean.endsWith('/')) {
    throw new Error('the file is not a path inside the repository');
  }
  if (clean.split('/').some((part) => part.toLowerCase() === '.git')) throw new Error('the file is inside .git');
  return clean;
}

// A revision is handed to git as an argument: nothing that reads as an option, or as a revision and a path.
function checkRevision(revision) {
  if (typeof revision !== 'string' || !revision || revision.startsWith('-') || /[\s\0:]/.test(revision)) {
    throw new Error('not a git revision: ' + String(revision).slice(0, 60));
  }
  return revision;
}

const inside = (folder, file) => {
  const way = path.relative(folder, file);
  return way !== '' && way !== '..' && !way.startsWith('..' + path.sep) && !path.isAbsolute(way);
};

// Which of this window's folders is the tour's repository, or undefined: this window then stays out of it.
function matchingFolder(repo, folders, realpath = fs.realpathSync) {
  const real = (folder) => {
    try { return realpath(folder); } catch { return undefined; }
  };
  if (typeof repo !== 'string' || !path.isAbsolute(repo)) return undefined;
  const wanted = real(repo);
  return wanted === undefined ? undefined : folders.find((folder) => real(folder) === wanted);
}

// The stop an open tour is on, or null. `where` changes when other lines must be shown, not when only words do.
function currentStop(tour) {
  if (!tour || tour.state !== 'open' || !Array.isArray(tour.stops)) return null;
  const n = tour.at, stop = tour.stops[n - 1];
  if (!stop || typeof stop !== 'object') return null;
  const side = stop.side === 'before' ? 'before' : 'after';
  const where = JSON.stringify([tour.id, tour.repo, tour.base, tour.head, n, stop.file, stop.lines, side]);
  return { id: tour.id, n, count: tour.stops.length, repo: tour.repo, base: tour.base, head: tour.head ?? null, side, stop, where };
}

// [from, to] counted from 1, as [first, last] counted from 0 inside a document of `count` lines.
function lineSpan(lines, count) {
  const clamp = (n) => Math.min(Math.max(Math.trunc(Number(n)) || 1, 1), Math.max(count, 1)) - 1;
  const [from, to] = Array.isArray(lines) ? lines : [];
  const first = clamp(from);
  return [first, Math.max(first, clamp(to))];
}

// What is asked about: the lines of a selection, from 0, as [from, to] counted from 1. One that ends before the first
// character of a line does not have that line.
function askedLines({ start, end }) {
  const last = end.character === 0 && end.line > start.line ? end.line - 1 : end.line;
  return [start.line + 1, last + 1];
}

// Plain text as markdown that shows as written; only `code` is honoured.
function plainMarkdown(text) {
  const escape = (piece) => piece.replace(/[!-/:-@[-`{-~]/g, '\\$&');     // every ASCII punctuation mark
  const line = (source) => source
    .replace(/\t/g, '    ')
    .replace(/^ +/, (spaces) => '\u00a0'.repeat(spaces.length))          // or four of them start a code block
    .split(/(`[^`]+`)/)
    .map((piece, i) => (i % 2 ? piece : escape(piece)))
    .join('');
  return String(text ?? '').replace(/\r\n?/g, '\n').split(/\n[ \t]*\n/)
    .map((paragraph) => paragraph.split('\n').map(line).join('  \n'))
    .join('\n\n');
}

// Runs one job at a time and keeps only the newest of those that arrive meanwhile. run(job, waiting) can ask
// waiting() for the job that has arrived since, to give up its own. merge(old, new) joins two that never ran.
function newestWins(run, { merge = (_old, job) => job, failed = () => {} } = {}) {
  let busy = false, next;
  return async function push(job) {
    next = next === undefined ? job : merge(next, job);
    if (busy) return;
    busy = true;
    while (next !== undefined) {
      const now = next;
      next = undefined;
      try { await run(now, () => next); } catch (error) { failed(error); }
    }
    busy = false;
  };
}

module.exports = { askedLines, checkRevision, cleanPath, currentStop, inside, lineSpan, matchingFolder, newestWins, plainMarkdown };
