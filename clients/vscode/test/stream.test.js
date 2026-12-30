'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { address, eventParser, follow, post, RETRY_MS } = require('../src/writer');

const parse = (pieces) => {
  const seen = [];
  const feed = eventParser((name, data) => seen.push([name, data]));
  pieces.forEach(feed);
  return seen;
};

test('events are read however the stream is cut', () => {
  const text = ': keep alive\n\nevent: tour\ndata: {"tour":\ndata: null}\n\nevent: tour\r\ndata: 2\r\n\r\n';
  const whole = [['tour', '{"tour":\nnull}'], ['tour', '2']];
  assert.deepStrictEqual(parse([text]), whole);
  assert.deepStrictEqual(parse([...text]), whole);
  for (let cut = 1; cut < text.length; cut++) assert.deepStrictEqual(parse([text.slice(0, cut), text.slice(cut)]), whole, `cut ${cut}`);
});

test('an event without an end is not one yet, and a comment is none', () => {
  assert.deepStrictEqual(parse([': 1\n', ': 2\n\n', 'event: tour\ndata: 1\n']), []);
});

test('an endless line is refused', () => {
  assert.throws(() => parse(['data: ', 'x'.repeat(9 * 1024 * 1024)]), /too large/);
});

test('only http and https, and a path on the address is kept', () => {
  assert.strictEqual(address('http://writer.example/writer/', '/api/tour').href, 'http://writer.example/writer/api/tour');
  assert.throws(() => address('file:///etc', '/passwd'), /http/);
});

test('waits longer each time, up to half a minute', () => assert.deepStrictEqual(RETRY_MS, [1000, 2000, 5000, 10000, 30000]));

async function serve(handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close(); } };
}

const until = async (check) => {
  for (let i = 0; i < 400 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.ok(check(), 'timed out');
};

test('connects again after a refusal, an end and a silence, and marks the first event of each', async () => {
  let calls = 0;
  const server = await serve((request, response) => {
    calls += 1;
    if (calls === 1) return response.writeHead(503).end();
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    response.write(`event: tour\ndata: {"tour": ${calls}}\n\nevent: tour\ndata: {"tour": ${calls * 10}}\n\n`);
    if (calls === 2) response.end();           // then the third connection says nothing more
  });
  const seen = [], lost = [];
  const stream = follow(server.url, { onTour: (tour, first) => seen.push([tour, first]), onLost: (why) => lost.push(why) },
    { retryMs: [5], quietMs: 60 });
  await until(() => calls >= 4 && seen.length >= 6);
  stream.stop();
  server.close();
  assert.deepStrictEqual(seen.slice(0, 4), [[2, true], [20, false], [3, true], [30, false]]);
  assert.match(lost[0], /503/);
  assert.match(lost[1], /closed/);
  assert.match(lost[2], /quiet/);
});

test('stop means stop', async () => {
  let calls = 0;
  const server = await serve((request, response) => { calls += 1; response.writeHead(503).end(); });
  const stream = follow(server.url, { onTour() {} }, { retryMs: [20] });
  await until(() => calls === 1);
  stream.stop();
  await new Promise((resolve) => setTimeout(resolve, 80));
  server.close();
  assert.strictEqual(calls, 1);
});

test('a post sends JSON and a refusal comes back in words', async () => {
  const got = [];
  const server = await serve((request, response) => {
    let body = '';
    request.on('data', (chunk) => { body += chunk; });
    request.on('end', () => {
      got.push([request.url, JSON.parse(body), request.headers.origin]);
      if (request.url === '/api/tour/go') response.writeHead(409).end('{"detail": "that was the last stop"}');
      else response.end('{"ok": true}');
    });
  });
  assert.deepStrictEqual(await post(server.url, '/api/tour/say', { n: 1, text: 'déjà' }), { ok: true });
  await assert.rejects(post(server.url, '/api/tour/go', { to: 'next' }), { message: 'that was the last stop' });
  server.close();
  assert.deepStrictEqual(got[0], ['/api/tour/say', { n: 1, text: 'déjà' }, undefined]);
});

test('lines the assistant points at are told apart from the tour', async () => {
  const server = await serve((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    response.write('event: look\ndata: {"id":"a","file":"/w/a.py","lines":[1,2]}\n\nevent: tour\ndata: {"tour":null}\n\n');
  });
  const looks = [], tours = [];
  const stream = follow(server.url, { onTour: (tour, first) => tours.push([tour, first]), onLook: (look) => looks.push(look) });
  await until(() => tours.length);
  stream.stop();
  server.close();
  assert.deepStrictEqual([looks, tours], [[{ id: 'a', file: '/w/a.py', lines: [1, 2] }], [[null, true]]]);
});
