import { LRUCache } from "./lru.js";

/** Wraps a one-argument function so that it remembers its results for the last `capacity` arguments. */
export function memoize(fn, capacity = 100) {
  const cache = new LRUCache(capacity);
  return (argument) => {
    if (cache.has(argument)) return cache.get(argument);
    const result = fn(argument);
    cache.set(argument, result);
    return result;
  };
}
