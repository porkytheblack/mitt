/**
 * Remembers users fetched from the user service for `ttlMs` milliseconds, so
 * pages that ask for the same user again don't wait on the network.
 * `fetchUser(id)` returns a promise of the user; `now` is the clock.
 */
export function createUserCache(fetchUser, { ttlMs = 60_000, now = Date.now } = {}) {
  const entries = new Map(); // id → { user, expires }
  const inFlight = new Map(); // id → the pending request every concurrent get shares

  return {
    /** The user with this id: from memory while it is fresh, else from the service. */
    get(id) {
      const entry = entries.get(id);
      if (entry && entry.expires > now()) return Promise.resolve(entry.user);
      const pending = inFlight.get(id);
      if (pending) return pending;
      const request = Promise.resolve()
        .then(() => fetchUser(id))
        .then((user) => {
          entries.set(id, { user, expires: now() + ttlMs });
          return user;
        })
        .finally(() => inFlight.delete(id));
      inFlight.set(id, request);
      return request;
    },

    /** Forgets one user, so the next `get` asks the service again. */
    invalidate(id) {
      entries.delete(id);
    },
  };
}
