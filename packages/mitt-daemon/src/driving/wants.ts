/**
 * What threads had a use for and went on without, since the person hasn't
 * allowed it: a language server for the files one has just written. By trust
 * key, for as long as whoever drives the thread may not have heard of it.
 */
export class Wants {
  private readonly keys = new Map<string, Set<string>>();

  /** Says whether that is new. */
  add(threadId: string, key: string): boolean {
    const wanted = this.keys.get(threadId) ?? new Set<string>();
    if (wanted.has(key)) return false;
    this.keys.set(threadId, wanted.add(key));
    return true;
  }

  of(threadId: string): ReadonlySet<string> {
    return this.keys.get(threadId) ?? new Set();
  }

  /** Lets go of what isn't among these any more. */
  keep(threadId: string, still: ReadonlySet<string>): void {
    const left = [...this.of(threadId)].filter((key) => still.has(key));
    if (left.length) this.keys.set(threadId, new Set(left));
    else this.keys.delete(threadId);
  }
}
