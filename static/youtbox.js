// The live updates a tab has made and the server has not yet confirmed. An update goes out at once; while one request
// is out, later ones wait and go together as one merged update; one that did not get through (the network dropped it,
// or the server was briefly unable) is kept and sent again, a little later each time. Yjs applies an update that has
// already been applied as a no-op, so a request whose answer was lost can safely be sent again.
//
//   post(update)  sends one update, resolves with the HTTP status and rejects when the network failed
//   merge(list)   one update that does what the list does, in order (Y.mergeUpdates)
//   onRefused(status)  the server will not take this update (a full writer, a document at its limit, a login that
//                 ended, a session that is over): it is dropped here, and the caller hands the text over some other way
//   onWaiting(status)  an update did not get through and will be sent again; the status is null for a network failure
//   onDelivered() the updates held back by a failure have now got through
// A paused outbox sends nothing and calls nothing back; what it holds stays held until it is resumed or discarded.
export function updateOutbox({ post, merge, onRefused, onWaiting, onDelivered, firstRetryMs = 500, lastRetryMs = 8000,
  maxBatchBytes = 700_000, schedule = setTimeout, cancel = clearTimeout }) {
  let queue = [];          // oldest first; the first `inFlight` of them are in the request that is out
  let inFlight = 0;
  let timer = null, delay = 0;
  let failing = false, paused = false, closed = false;
  let epoch = 0;           // moves on when the queue is thrown away, so a request that was out then cannot put it back
  let idleWaiters = [];

  const transient = (status) => status === 408 || status === 429 || status === 502 || status === 503 || status === 504;
  const releaseIdle = () => { const waiters = idleWaiters; idleWaiters = []; waiters.forEach((ok) => ok()); };

  async function flush() {
    if (closed || paused || inFlight || !queue.length) return;
    let sent = 1, bytes = queue[0].length;
    while (sent < queue.length && bytes + queue[sent].length <= maxBatchBytes) bytes += queue[sent++].length;   // a request has a size limit
    inFlight = sent;
    const mine = epoch;
    const body = sent > 1 ? merge(queue.slice(0, sent)) : queue[0];
    let status = null;
    try { status = await post(body); } catch (_) { /* the network failed: status stays null */ }
    if (closed) return;
    inFlight = 0;
    releaseIdle();
    if (mine !== epoch) return;
    if (status !== null && !transient(status)) {
      const delivered = status >= 200 && status < 300;
      if (paused && !delivered) return;   // a refusal is not an update the server has: it stays held, for whoever hands the text over
      queue.splice(0, sent);
      const wasFailing = failing;
      failing = false;
      if (paused) return;
      if (delivered) {
        delay = 0;
        if (wasFailing) onDelivered();
      } else onRefused(status);
      flush();
      return;
    }
    queue.splice(0, sent, body);
    failing = true;
    if (paused) return;
    delay = delay ? Math.min(delay * 2, lastRetryMs) : firstRetryMs;
    timer = schedule(() => { timer = null; flush(); }, delay);
    onWaiting(status);
  }

  return {
    push(update) {
      if (closed) return;
      queue.push(update);
      if (paused && !inFlight && queue.length > 32) queue = [merge(queue)];
      if (!timer) flush();
    },
    // The connection is thought to be back: send what is waiting now rather than at the end of the delay.
    retryNow() {
      if (closed || paused || !queue.length) return;
      cancel(timer); timer = null; delay = 0;
      flush();
    },
    // Nothing more is sent, and a request that is out is not acted on when it answers. What is held stays held.
    pause() { paused = true; cancel(timer); timer = null; },
    resume() {
      if (closed || !paused) return;
      paused = false; delay = 0;
      flush();
    },
    // Resolves once no request is out (a request is given up on by the caller's own timeout).
    idle: () => (inFlight ? new Promise((ok) => idleWaiters.push(ok)) : Promise.resolve()),
    // What is held has been handed to the server some other way and is not to be sent.
    discard() { epoch++; queue = []; failing = false; },
    isPaused: () => paused,
    pending: () => queue.length > 0,
    waiting: () => failing && !paused && queue.length > 0,   // updates are held back by a failure, so the server's text is behind this tab's
    close() { closed = true; cancel(timer); timer = null; queue = []; releaseIdle(); },
  };
}
