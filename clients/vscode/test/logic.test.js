'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { askedLines, checkRevision, cleanPath, currentStop, lineSpan, matchingFolder, newestWins, plainMarkdown, recentMessages, wrap } = require('../src/logic');

test('the lines asked about are those with something selected on them', () => {
  const at = (line, character) => ({ line, character });
  assert.deepStrictEqual(askedLines({ start: at(4, 2), end: at(4, 2) }), [5, 5]);
  assert.deepStrictEqual(askedLines({ start: at(4, 2), end: at(6, 1) }), [5, 7]);
  assert.deepStrictEqual(askedLines({ start: at(4, 0), end: at(6, 0) }), [5, 6]);
});

test('a file must be a path inside the repository', () => {
  assert.strictEqual(cleanPath('src/./a.py'), 'src/a.py');
  assert.strictEqual(cleanPath('..notes'), '..notes');
  for (const bad of ['', '.', '..', '../a', 'a/../../b', '/etc/passwd', 'a/', 'a\0b', '.git/config', 'x/.GIT/y', null]) {
    assert.throws(() => cleanPath(bad), undefined, String(bad));
  }
});

test('a revision cannot be an option or hold a path', () => {
  for (const good of ['HEAD', 'HEAD~2', 'main', 'v1.0^', '0a1b2c3']) assert.strictEqual(checkRevision(good), good);
  for (const bad of ['-p', '--output=/tmp/x', '', 'HEAD:a', 'a b', 'a\n', null, 7]) {
    assert.throws(() => checkRevision(bad), /not a git revision/, String(bad));
  }
});

test('only a window holding the repository acts, by real path', () => {
  const links = { '/home/sam/link': '/srv/kite', '/srv/kite': '/srv/kite', '/srv/other': '/srv/other' };
  const realpath = (folder) => {
    if (!(folder in links)) throw new Error('ENOENT');
    return links[folder];
  };
  assert.strictEqual(matchingFolder('/srv/kite', ['/srv/other', '/home/sam/link'], realpath), '/home/sam/link');
  assert.strictEqual(matchingFolder('/home/sam/link', ['/srv/kite'], realpath), '/srv/kite');
  assert.strictEqual(matchingFolder('/srv/kite', ['/srv/other', '/gone'], realpath), undefined);
  assert.strictEqual(matchingFolder('/gone', ['/gone'], realpath), undefined);
  assert.strictEqual(matchingFolder('kite', ['/srv/kite'], realpath), undefined);
});

const tour = (change = {}, stop = {}) => ({
  id: 't', repo: '/srv/kite', base: 'HEAD', head: null, at: 1, state: 'open',
  stops: [{ title: 'One', note: 'n', file: 'a', lines: [1, 2], messages: [], ...stop }], ...change,
});

test('words changing is not another place; lines changing is', () => {
  const at = currentStop(tour());
  assert.strictEqual(currentStop(tour({}, { note: 'new', messages: [{ id: 'm' }] })).where, at.where);
  assert.notStrictEqual(currentStop(tour({}, { lines: [2, 2] })).where, at.where);
  assert.notStrictEqual(currentStop(tour({}, { side: 'before' })).where, at.where);
  assert.notStrictEqual(currentStop(tour({ head: 'main' })).where, at.where);
  for (const none of [null, tour({ state: 'ended' }), tour({ at: 2 }), tour({ stops: 'x' })]) assert.strictEqual(currentStop(none), null);
});

test('lines are kept inside the document', () => {
  assert.deepStrictEqual(lineSpan([2, 4], 10), [1, 3]);
  assert.deepStrictEqual(lineSpan([8, 40], 10), [7, 9]);
  assert.deepStrictEqual(lineSpan([5, 2], 10), [4, 4]);
  assert.deepStrictEqual(lineSpan(undefined, 0), [0, 0]);
});

test('plain text shows as written, and only code, bold and lists are drawn', () => {
  assert.strictEqual(plainMarkdown('a **b** `c*d` [e](command:f)'), 'a **b** `c*d` \\[e\\]\\(command\\:f\\)');
  assert.strictEqual(plainMarkdown('**[x](y):** 2 * 3 ** 4'), '**\\[x\\]\\(y\\)\\:** 2 \\* 3 \\*\\* 4');
  assert.strictEqual(plainMarkdown('Two:\n- **a:** one\n- `b`\nand on'), 'Two\\:\n\n- **a\\:** one\n- `b`\n\nand on');
  assert.strictEqual(plainMarkdown('<img> &amp; $(zap)'), '\\<img\\> \\&amp\\; \\$\\(zap\\)');
  assert.strictEqual(plainMarkdown('an odd ` tick'), 'an odd \\` tick');
  assert.strictEqual(plainMarkdown('one\ntwo\n\n    three'), 'one  \ntwo\n\n\u00a0\u00a0\u00a0\u00a0three');
  assert.strictEqual(plainMarkdown('https://x.example'), 'https\\:\\/\\/x\\.example');
});

test('a list line that was broken stays in its item', () => {
  assert.strictEqual(plainMarkdown('- one\n  more\n- two\nafter'), '- one  \n  more\n- two\n\nafter');
});

test('a long conversation shows its last question and what came after, with the rest folded', () => {
  const said = (...by) => by.map((who, id) => ({ id, by: who === 'o' ? 'owner' : 'assistant' }));
  const ids = (messages) => { const { earlier, recent } = recentMessages(messages); return [earlier.length, recent.map((m) => m.id)]; };
  assert.deepStrictEqual(ids(said('o', 'a', 'o')), [0, [0, 1, 2]]);
  assert.deepStrictEqual(ids(said('o', 'a', 'o', 'a')), [2, [2, 3]]);
  assert.deepStrictEqual(ids(said('o', 'a', 'a', 'a', 'a')), [2, [2, 3, 4]]);
  assert.deepStrictEqual(ids(said('o', 'a', 'o', 'a', 'o')), [4, [4]]);
});

test('lines are broken at a width, never inside code or bold', () => {
  assert.strictEqual(wrap('one two three four', 9), 'one two\nthree\nfour');
  assert.strictEqual(wrap('call `f(a, b, c)` now', 8), 'call\n`f(a, b, c)`\nnow');
  assert.strictEqual(wrap('- **a b:** one two', 10), '- **a b:**\n  one two');
  assert.strictEqual(wrap('as it\n\n  is', 0), 'as it\n\n  is');
  assert.strictEqual(wrap('a\n\nb', 40), 'a\n\nb');
});

test('the newest job wins, and the one running is told', async () => {
  const ran = [];
  let release;
  const push = newestWins(async (job, waiting) => {
    ran.push(job.n);
    if (job.n === 1) await new Promise((resolve) => { release = resolve; });
    ran.push(`saw ${waiting()?.n} ${waiting()?.again}`);
  }, { merge: (old, job) => ({ ...job, again: old.again || job.again }) });
  const done = push({ n: 1 });
  push({ n: 2, again: true });
  push({ n: 3, again: false });
  release();
  await done;
  assert.deepStrictEqual(ran, [1, 'saw 3 true', 3, 'saw undefined undefined']);
});

test('a job that fails does not stop the next', async () => {
  const ran = [], failed = [];
  const push = newestWins(async (job) => {
    ran.push(job);
    if (job === 1) throw new Error('no');
  }, { failed: (error) => failed.push(error.message) });
  await push(1);
  await push(2);
  assert.deepStrictEqual([ran, failed], [[1, 2], ['no']]);
});
