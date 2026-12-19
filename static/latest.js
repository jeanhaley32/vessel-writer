// "The latest one wins" for requests that replace each other (opening a document): begin() starts a new
// round, aborts the previous round's requests, and hands back a ticket. A ticket knows whether it is still
// the latest, so whatever a stale round gets back later is dropped instead of overwriting the newer one.
export function latestWins() {
  let round = 0;
  let controller = null;
  return {
    begin() {
      const mine = ++round;
      if (controller) controller.abort();
      controller = new AbortController();
      return { signal: controller.signal, isLatest: () => mine === round };
    },
  };
}

// A request that was cancelled on purpose is not a failure to tell anyone about.
export const wasAborted = (error) => !!error && error.name === "AbortError";
