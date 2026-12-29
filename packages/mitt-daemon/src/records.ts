import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** What names the record of a thread. */
export const byThread = ({ threadId }: { readonly threadId: string }): string => threadId;

/** What a plugin or the app remembers of each of several things: `<key>.json` files in a folder of its own. */
export class Records<T> {
  /** A key names a file, so it holds nothing that means something in a path. */
  constructor(readonly dir: string, private readonly keyOf: (record: T) => string) {}

  async read(key: string): Promise<T | undefined> {
    try {
      return JSON.parse(await readFile(this.file(key), "utf8")) as T;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
  }

  /** Every record. One that can't be read is an error, unless someone wants to hear of it. */
  async all(unreadable?: (key: string, error: Error) => void): Promise<T[]> {
    const names = await readdir(this.dir).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return [];
      throw error;
    });
    const keys = names.filter((name) => name.endsWith(".json")).map((name) => name.slice(0, -".json".length));
    const records = await Promise.all(keys.map((key) => (unreadable ? this.read(key).catch((error: Error) => void unreadable(key, error)) : this.read(key))));
    return records.filter((record): record is Awaited<T> => record !== undefined);
  }

  async write(record: T): Promise<void> {
    const file = this.file(this.keyOf(record));
    const temporary = `${file}.tmp`;
    await mkdir(this.dir, { recursive: true });
    await writeFile(temporary, `${JSON.stringify(record, null, 2)}\n`);
    await rename(temporary, file);
  }

  async remove(key: string): Promise<void> {
    await rm(this.file(key), { force: true });
  }

  private file(key: string): string {
    return join(this.dir, `${key}.json`);
  }
}
