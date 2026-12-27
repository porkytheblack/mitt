import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** What a plugin remembers of threads, one record for each: `<threadId>.json` files in a folder of its own. */
export class Records<T extends { readonly threadId: string }> {
  constructor(readonly dir: string) {}

  async read(threadId: string): Promise<T | undefined> {
    try {
      return JSON.parse(await readFile(this.file(threadId), "utf8")) as T;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
  }

  /** Every record. One that can't be read is an error, unless someone wants to hear of it. */
  async all(unreadable?: (threadId: string, error: Error) => void): Promise<T[]> {
    const names = await readdir(this.dir).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return [];
      throw error;
    });
    const threads = names.filter((name) => name.endsWith(".json")).map((name) => name.slice(0, -".json".length));
    const records = await Promise.all(threads.map((threadId) => (unreadable ? this.read(threadId).catch((error: Error) => void unreadable(threadId, error)) : this.read(threadId))));
    return records.filter((record) => record !== undefined);
  }

  async write(record: T): Promise<void> {
    const file = this.file(record.threadId);
    const temporary = `${file}.tmp`;
    await mkdir(this.dir, { recursive: true });
    await writeFile(temporary, `${JSON.stringify(record, null, 2)}\n`);
    await rename(temporary, file);
  }

  async remove(threadId: string): Promise<void> {
    await rm(this.file(threadId), { force: true });
  }

  private file(threadId: string): string {
    return join(this.dir, `${threadId}.json`);
  }
}
