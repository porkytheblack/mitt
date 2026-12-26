/**
 * A map with a fixed capacity that forgets its least recently used entry when
 * a new one would take it over capacity. `get` and `set` count as uses of a
 * key; `has`, `peek`, `keys` and `size` do not.
 */
export class LRUCache {
  // A Map iterates in insertion order, so re-inserting a key on use keeps it ordered by recency.
  #entries = new Map();
  #capacity;

  /** `capacity`: how many entries it holds, a whole number of at least 1; anything else throws a RangeError. */
  constructor(capacity) {
    if (!Number.isInteger(capacity) || capacity < 1) throw new RangeError(`capacity must be a whole number of at least 1, not ${capacity}`);
    this.#capacity = capacity;
  }

  /** The value stored under `key`, or undefined; marks `key` as the most recently used. */
  get(key) {
    if (!this.#entries.has(key)) return undefined;
    const value = this.#entries.get(key);
    this.#entries.delete(key);
    this.#entries.set(key, value);
    return value;
  }

  /**
   * Stores `value` under `key` (replacing any value already there) as the most
   * recently used entry, first evicting the least recently used entry if a new
   * key would take the cache over capacity. Returns the cache.
   */
  set(key, value) {
    if (this.#entries.has(key)) this.#entries.delete(key);
    else if (this.#entries.size === this.#capacity) this.#entries.delete(this.#entries.keys().next().value);
    this.#entries.set(key, value);
    return this;
  }

  /** Whether `key` is stored, even with an undefined value. */
  has(key) {
    return this.#entries.has(key);
  }

  /** The value stored under `key`, or undefined, without marking it used. */
  peek(key) {
    return this.#entries.get(key);
  }

  /** Removes `key`; returns whether it was there. */
  delete(key) {
    return this.#entries.delete(key);
  }

  /** How many entries are stored. */
  get size() {
    return this.#entries.size;
  }

  /** An array of the stored keys, least recently used first. */
  keys() {
    return [...this.#entries.keys()];
  }
}
