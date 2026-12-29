/** Works on many things, so many at a time, and answers with what came of each, in their order. */
export async function inBatches<T, R>(items: ReadonlyArray<T>, size: number, { signal }: { readonly signal?: AbortSignal }, work: (item: T) => Promise<R>): Promise<R[]> {
  const done: R[] = [];
  for (let start = 0; start < items.length; start += size) {
    signal?.throwIfAborted();
    done.push(...(await Promise.all(items.slice(start, start + size).map(work))));
  }
  return done;
}
