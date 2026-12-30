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
// A paused outbox sends nothing and calls nothing back, and what it holds stays held: the session it was for is over.
const FAULTS_MOST = 6;      // about half a minute, as the wait between them grows

export function updateOutbox({ post, merge, onRefused, onWaiting, onDelivered, firstRetryMs = 500, lastRetryMs = 8000,
  maxBatchBytes = 700_000, schedule = setTimeout, cancel = clearTimeout }) {
  let queue = [];          // oldest first; the first `inFlight` of them are in the request that is out
  let inFlight = 0;
  let timer = null, delay = 0, faults = 0;      // `faults`: the 500s in a row
  let failing = false, paused = false, closed = false;
  let drainWaiters = [];

  // 507 is a full writer, which says no and means it. A 500 may be this very update's fault, so it is tried a few times only.
  const transient = (status) => status === 408 || status === 429 || (status > 500 && status < 600 && status !== 507) || (status === 500 && faults < FAULTS_MOST);
  const releaseDrained = (answer) => { const waiters = drainWaiters; drainWaiters = []; waiters.forEach((ok) => ok(answer)); };

  async function flush() {
    if (closed || paused || inFlight || !queue.length) return;
    let sent = 1, bytes = queue[0].length;
    while (sent < queue.length && bytes + queue[sent].length <= maxBatchBytes) bytes += queue[sent++].length;   // a request has a size limit
    inFlight = sent;
    const body = sent > 1 ? merge(queue.slice(0, sent)) : queue[0];
    let status = null;
    try { status = await post(body); } catch (_) { /* the network failed: status stays null */ }
    if (closed) return;
    inFlight = 0;
    faults = status === 500 ? faults + 1 : 0;
    if (status !== null && !transient(status)) {
      const delivered = status >= 200 && status < 300;
      if (paused && !delivered) return;   // a refusal is not an update the server has: it stays held, for whoever hands the text over
      queue.splice(0, sent);
      const wasFailing = failing;
      failing = false;
      if (paused) return;
      if (delivered) {
        delay = 0;
        if (!queue.length) releaseDrained(true);
        if (wasFailing) onDelivered();
      } else { releaseDrained(false); onRefused(status); }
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
    pause() { paused = true; cancel(timer); timer = null; releaseDrained(false); },
    // Resolves true once everything pushed has been delivered, and false if it has not been within `ms`, or the outbox
    // is closed or paused first. The outbox keeps trying meanwhile.
    drained(ms) {
      if (!queue.length && !inFlight) return Promise.resolve(true);
      if (closed || paused) return Promise.resolve(false);
      return new Promise((ok) => {
        const waiter = (answer) => { cancel(giveUp); ok(answer); };
        const giveUp = schedule(() => { drainWaiters = drainWaiters.filter((w) => w !== waiter); ok(false); }, ms);
        drainWaiters.push(waiter);
      });
    },
    isPaused: () => paused,
    pending: () => queue.length > 0,
    waiting: () => failing && !paused && queue.length > 0,   // updates are held back by a failure, so the server's text is behind this tab's
    close() { closed = true; cancel(timer); timer = null; queue = []; releaseDrained(false); },
  };
}
