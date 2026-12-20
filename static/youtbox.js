// The live updates a tab has made and the server has not yet confirmed. An update goes out at once; while one request
// is out, later ones wait and go together as one merged update; one that did not get through (the network dropped it,
// or the server was briefly unable) is kept and sent again, a little later each time. Yjs applies an update that has
// already been applied as a no-op, so a request whose answer was lost can safely be sent again.
//
//   post(update)  sends one update, resolves with the HTTP status and rejects when the network failed
//   merge(list)   one update that does what the list does, in order (Y.mergeUpdates)
//   onRefused(status)  the server will not take this update (a full writer, a document at its limit, a login that
//                 ended): it is dropped here, and the caller hands the text over some other way
//   onWaiting()   an update did not get through and will be sent again
//   onDelivered() the updates held back by a failure have now got through
export function updateOutbox({ post, merge, onRefused, onWaiting, onDelivered, firstRetryMs = 500, lastRetryMs = 8000, schedule = setTimeout, cancel = clearTimeout }) {
  let queue = [];          // oldest first; the first `inFlight` of them are in the request that is out
  let inFlight = 0;
  let timer = null, delay = 0;
  let failing = false, paused = false, closed = false;

  const transient = (status) => status === 408 || status === 429 || status >= 500;

  async function flush() {
    if (closed || paused || inFlight || !queue.length) return;
    const sent = queue.length;
    inFlight = sent;
    const body = sent > 1 ? merge(queue) : queue[0];
    let status = null;
    try { status = await post(body); } catch (_) { /* the network failed: status stays null */ }
    if (closed) return;
    inFlight = 0;
    if (status !== null && !transient(status)) {
      queue.splice(0, sent);
      if (status >= 200 && status < 300) {
        delay = 0;
        if (failing) { failing = false; onDelivered(); }
      } else { failing = false; onRefused(status); }
      flush();
      return;
    }
    queue.splice(0, sent, body);
    failing = true;
    delay = delay ? Math.min(delay * 2, lastRetryMs) : firstRetryMs;
    timer = schedule(() => { timer = null; flush(); }, delay);
    onWaiting();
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
    // The session this tab was editing is over. What is held stays held, for the caller to hand over as text.
    pause() { paused = true; cancel(timer); timer = null; },
    pending: () => queue.length > 0,
    waiting: () => failing && queue.length > 0,   // updates are held back by a failure, so the server's text is behind this tab's
    close() { closed = true; cancel(timer); timer = null; queue = []; },
  };
}
