// Talks to the writer with Node's own http: one long stream of the tour, and short requests.
'use strict';
const http = require('node:http');
const https = require('node:https');

const RETRY_MS = [1000, 2000, 5000, 10000, 30000];
const QUIET_MS = 45000;                  // the writer says something every 15 s
const MAX_CHARS = 8 * 1024 * 1024;

function address(base, route) {
  const url = new URL(base.replace(/\/+$/, '') + route);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('writerTour.url must be an http or https address');
  return url;
}

const client = (url) => (url.protocol === 'https:' ? https : http);

// Server-sent events, fed in pieces cut anywhere. Calls onEvent(name, data) once for each whole event.
function eventParser(onEvent) {
  let rest = '', name = '', data = [], size = 0;
  return function feed(chunk) {
    const lines = (rest + chunk).split(/\r\n|\n|\r(?!$)/);     // a last "\r" may be half of "\r\n"
    rest = lines.pop();
    for (const line of lines) {
      if (line === '') {
        if (data.length) onEvent(name || 'message', data.join('\n'));
        name = '', data = [], size = 0;
        continue;
      }
      const colon = line.indexOf(':');
      if (colon === 0) continue;                                // a comment
      const field = colon < 0 ? line : line.slice(0, colon);
      const value = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '');
      if (field === 'event') name = value;
      else if (field === 'data') data.push(value), size += value.length;
    }
    if (size + rest.length > MAX_CHARS) throw new Error('the writer sent an event too large to read');
  };
}

// Holds the tour stream, and connects again when it drops. onTour(tour, first): `first` for the one that
// arrives on connecting. onLook(look): lines the assistant points at. onLost(why) each time the stream is lost.
function follow(base, { onTour, onLook = () => {}, onLost = () => {} }, { retryMs = RETRY_MS, quietMs = QUIET_MS } = {}) {
  let tries = 0, request = null, timer = null, stopped = false;

  function connect() {
    let over = false, first = true;
    const lost = (why) => {
      if (over || stopped) return;
      over = true;
      request?.destroy();
      onLost(why);
      timer = setTimeout(connect, retryMs[Math.min(tries++, retryMs.length - 1)]);
    };
    try {
      const url = address(base, '/api/tour/stream');
      request = client(url).get(url, { headers: { Accept: 'text/event-stream' }, agent: false }, (response) => {
        if (response.statusCode !== 200) return lost(`the writer answered ${response.statusCode}`);
        const feed = eventParser((name, data) => {
          if (!['tour', 'look'].includes(name) || over || stopped) return;
          let said;
          try { said = JSON.parse(data); } catch { return lost('the writer sent something that is not JSON'); }
          if (name === 'look') return onLook(said);
          const tour = said.tour ?? null;
          tries = 0;
          const was = first;
          first = false;
          onTour(tour, was);
        });
        response.setEncoding('utf8');
        response.on('data', (chunk) => {
          try { feed(chunk); } catch (error) { lost(error.message); }
        });
        response.on('end', () => lost('the writer closed the stream'));
        response.on('error', (error) => lost(error.message));
      });
      request.setTimeout(quietMs, () => lost('the stream went quiet'));
      request.on('error', (error) => lost(error.message));
    } catch (error) {
      lost(error.message);
    }
  }

  connect();
  return {
    stop() {
      stopped = true;
      clearTimeout(timer);
      request?.destroy();
    },
  };
}

// The words of a refusal, however the writer put them.
function refusal(status, body) {
  const said = body?.detail ?? body?.why ?? body?.error ?? body?.problems;
  if (typeof said === 'string') return said;
  return said ? JSON.stringify(said) : `the writer answered ${status}`;
}

// Resolves with the JSON answer of a 2xx, and rejects with words for anything else.
function post(base, route, body, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const url = address(base, route);
    const sent = Buffer.from(JSON.stringify(body));
    const headers = { 'Content-Type': 'application/json', 'Content-Length': sent.length };
    const request = client(url).request(url, { method: 'POST', headers }, (response) => {
      let text = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => { text += chunk; });
      response.on('error', reject);
      response.on('end', () => {
        let answer = null;
        try { answer = JSON.parse(text); } catch {}
        if (response.statusCode >= 200 && response.statusCode < 300) resolve(answer);
        else reject(new Error(refusal(response.statusCode, answer)));
      });
    });
    request.setTimeout(timeoutMs, () => request.destroy(new Error('the writer did not answer in time')));
    request.on('error', reject);
    request.end(sent);
  });
}

module.exports = { RETRY_MS, address, eventParser, follow, post };
