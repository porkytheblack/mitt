import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { TurnStatus } from "../../plugin.js";

export type FileChangeKind = "added" | "modified" | "deleted";

/** One file a turn changed. A rename shows as the old path deleted and the new one added. */
export interface FileChange {
  /** Relative to the workspace root, with `/` between folders. */
  readonly path: string;
  readonly change: FileChangeKind;
  /** Lines added and removed; both 0 for a binary file. */
  readonly added: number;
  readonly removed: number;
}

/** What one turn changed in one workspace root, and where its snapshots are. */
export interface TurnRecord {
  readonly runId: string;
  readonly threadId: string;
  readonly root: string;
  /** The snapshot commits in the shadow repository, from just before and just after the turn. */
  readonly before: string;
  readonly after: string;
  readonly startedAt: string;
  readonly endedAt: string;
  readonly status: TurnStatus;
  readonly files: ReadonlyArray<FileChange>;
  /** Set once the turn's changes were put back. */
  readonly undoneAt?: string;
}

/**
 * A workspace root's turns, kept as one JSON file. Writers hold the root's
 * lock; a write replaces the file in one rename, so readers never need it.
 */
export class TurnLog {
  constructor(private readonly file: string) {}

  async all(): Promise<TurnRecord[]> {
    try {
      return JSON.parse(await readFile(this.file, "utf8")) as TurnRecord[];
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
  }

  async find(runId: string): Promise<TurnRecord | undefined> {
    return (await this.all()).find((turn) => turn.runId === runId);
  }

  /** Adds the record, or replaces the one with its run id. */
  async save(record: TurnRecord): Promise<void> {
    const others = (await this.all()).filter((turn) => turn.runId !== record.runId);
    await this.write([...others, record]);
  }

  async remove(runId: string): Promise<void> {
    await this.removeAll(new Set([runId]));
  }

  async removeAll(runIds: ReadonlySet<string>): Promise<void> {
    const turns = await this.all();
    const kept = turns.filter((turn) => !runIds.has(turn.runId));
    if (kept.length < turns.length) await this.write(kept);
  }

  private async write(turns: ReadonlyArray<TurnRecord>): Promise<void> {
    await mkdir(dirname(this.file), { recursive: true });
    const temporary = `${this.file}.tmp`;
    await writeFile(temporary, `${JSON.stringify(turns, null, 2)}\n`);
    await rename(temporary, this.file);
  }
}
