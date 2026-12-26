/**
 * Work on one thing, one piece after another: each starts from what the last
 * one left, so two clients' changes never undo each other. Work on different
 * things goes on at once.
 */
export class InTurn {
  /** The last piece of work asked for on each thing, while there is one: the next waits for it. */
  private readonly last = new Map<string, Promise<unknown>>();

  /** Runs `work` once what was asked for before it on `key` is done, however that went. */
  run<T>(key: string, work: () => Promise<T>): Promise<T> {
    const running = (this.last.get(key) ?? Promise.resolve()).then(work, work);
    this.last.set(key, running);
    const done = () => {
      if (this.last.get(key) === running) this.last.delete(key);
    };
    running.then(done, done);
    return running;
  }
}
