/**
 * A map with a fixed capacity that forgets its least recently used entry when
 * a new one would take it over capacity. `get` and `set` count as uses of a
 * key; `has`, `peek`, `keys` and `size` do not.
 */
export class LRUCache {
  /** `capacity`: how many entries it holds, a whole number of at least 1; anything else throws a RangeError. */
  constructor(capacity) {
    throw new Error("not implemented");
  }

  /** The value stored under `key`, or undefined; marks `key` as the most recently used. */
  get(key) {
    throw new Error("not implemented");
  }

  /**
   * Stores `value` under `key` (replacing any value already there) as the most
   * recently used entry, first evicting the least recently used entry if a new
   * key would take the cache over capacity. Returns the cache.
   */
  set(key, value) {
    throw new Error("not implemented");
  }

  /** Whether `key` is stored, even with an undefined value. */
  has(key) {
    throw new Error("not implemented");
  }

  /** The value stored under `key`, or undefined, without marking it used. */
  peek(key) {
    throw new Error("not implemented");
  }

  /** Removes `key`; returns whether it was there. */
  delete(key) {
    throw new Error("not implemented");
  }

  /** How many entries are stored. */
  get size() {
    throw new Error("not implemented");
  }

  /** An array of the stored keys, least recently used first. */
  keys() {
    throw new Error("not implemented");
  }
}
