import { randomUUID } from "node:crypto";
import { mkdir, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";

/** A file, or a folder, that is whole, waiting to be put where it belongs. */
export interface Draft {
  readonly path: string;
  /** Puts it there in one step, in place of what may be there. */
  place(target: string): Promise<void>;
  discard(): Promise<void>;
}

/**
 * Files are written here first and moved into place once they are whole, so
 * whoever reads one finds all of it or none, even when the daemon stops half
 * way through. What a stopped daemon left is cleared as the next one opens it.
 */
export class Drafts {
  private constructor(private readonly dir: string) {}

  /** `dir` must be on the disk the files end up on, and hold nothing else: it is emptied. */
  static async open(dir: string): Promise<Drafts> {
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { recursive: true, mode: 0o700 });
    return new Drafts(dir);
  }

  /** A draft with what `write` puts in it. When that fails nothing is left. */
  async make(write: (path: string) => Promise<void>): Promise<Draft> {
    const path = join(this.dir, randomUUID());
    const discard = () => rm(path, { recursive: true, force: true });
    try {
      await write(path);
    } catch (error) {
      await discard();
      throw error;
    }
    return {
      path,
      discard,
      async place(target) {
        await mkdir(dirname(target), { recursive: true });
        await rename(path, target);
      },
    };
  }
}
