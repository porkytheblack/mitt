import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** What the plugin remembers about a worktree it made: enough to give it back and to clean it up. */
export interface WorktreeRecord {
  readonly threadId: string;
  readonly projectRoot: string;
  /** The worktree's folder. */
  readonly path: string;
  /** Where the thread works: `path`, or the project's own folder inside it when the project is part of a larger repository. */
  readonly root: string;
  readonly branch: string;
  /** The commit the branch started from. */
  readonly base: string;
  /** The branch the project had checked out then (`refs/heads/main`), unless its HEAD was detached. */
  readonly baseBranch?: string;
  readonly createdAt: string;
}

/**
 * One project's worktree records: `<threadId>.json` files beside the worktree
 * folders, in `<home>/<key of project root>/`.
 */
export class WorktreeRecords {
  constructor(readonly dir: string) {}

  async read(threadId: string): Promise<WorktreeRecord | undefined> {
    try {
      return JSON.parse(await readFile(this.file(threadId), "utf8")) as WorktreeRecord;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
  }

  async all(): Promise<WorktreeRecord[]> {
    const names = await readdir(this.dir).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return [];
      throw error;
    });
    const records = await Promise.all(
      names.filter((name) => name.endsWith(".json")).map((name) => this.read(name.slice(0, -".json".length))),
    );
    return records.filter((record): record is WorktreeRecord => record !== undefined);
  }

  async write(record: WorktreeRecord): Promise<void> {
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
