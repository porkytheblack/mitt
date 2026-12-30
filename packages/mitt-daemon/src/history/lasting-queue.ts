import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MemoryAdapter, type Run, type RunClaim, type RunPatch, type RunStatus } from "station-signal";

/** How many runs that ended are kept, the newest. The record of all that ran is `RunHistory`'s. */
const KEPT_ENDED = 100;
/** The longest text kept of what an ended run was asked: nobody works on it any more, and a picture is megabytes. */
const KEPT_CHARS = 8_000;

const ENDED: RunStatus[] = ["completed", "failed", "cancelled"];
const DATES: ReadonlySet<string> = new Set(["nextRunAt", "lastRunAt", "startedAt", "completedAt", "createdAt", "leaseExpiresAt", "claimedAt", "scheduledFor"]);

const folderIn = (dataDir: string): string => join(dataDir, "runs");
const fileOf = (folder: string, id: string): string => join(folder, `${id}.json`);

/**
 * Foundry's run queue for an app that a daemon hosts, for `runQueue` in its
 * `foundry.application.ts`: a file for each run in the daemon's data
 * directory, so runs that wait their turn go on after a restart. It works as
 * Station's queue in memory does, and every change is on disk before it
 * counts. Foundry opens it in the one process that works it.
 */
export class LastingQueue extends MemoryAdapter {
  private constructor(private readonly folder: string) {
    super({ maxRuns: Infinity });
  }

  static async open(dataDir: string): Promise<LastingQueue> {
    const queue = new LastingQueue(folderIn(dataDir));
    mkdirSync(queue.folder, { recursive: true, mode: 0o700 });
    for (const run of readRuns(queue.folder)) await queue.hold(run);
    return queue;
  }

  override async addRun(run: Run): Promise<void> {
    if (await this.getRun(run.id)) throw new Error(`There is a run ${run.id} already.`);
    this.write(run);
    await this.hold(run);
  }

  override async updateRun(id: string, patch: RunPatch): Promise<void> {
    // A lease is renewed every few seconds, and means nothing to the next process.
    if (Object.keys(patch).every((key) => key === "leaseExpiresAt")) return super.updateRun(id, patch);
    await this.change(id, () => super.updateRun(id, patch));
  }

  override claimRun(id: string, claim: RunClaim): Promise<Run | null> {
    return this.change(id, () => super.claimRun(id, claim));
  }

  override cancelRun(id: string, completedAt: Date): Promise<boolean> {
    return this.change(id, () => super.cancelRun(id, completedAt));
  }

  override async removeRun(id: string): Promise<void> {
    rmSync(fileOf(this.folder, id), { force: true });
    await super.removeRun(id);
  }

  override async purgeRuns(olderThan: Date, statuses: RunStatus[]): Promise<number> {
    const old = (await this.listAllRuns({ statuses })).filter(({ completedAt }) => completedAt && completedAt < olderThan);
    for (const { id } of old) await this.removeRun(id);
    return old.length;
  }

  /** Changes a run and writes it down. When that fails, as on a full disk, the run is as it was. */
  private async change<T>(id: string, work: () => Promise<T>): Promise<T> {
    const held = await this.getRun(id);
    const before = held && { ...held };
    const result = await work();
    const now = await this.getRun(id);
    // One whose thread was deleted has no file any more, and gets none again.
    if (!before || !now || (isOver(before) && !this.isKept(id))) return result;
    const ends = isOver(now) && !isOver(before);
    if (ends) await super.updateRun(id, { input: shortened(now.input) });
    try {
      this.write(now);
    } catch (error) {
      await super.removeRun(id);
      await this.hold(before);
      throw error;
    }
    if (ends) await this.letGo();
    return result;
  }

  /** Lets go of the oldest that ended, when there are many, and of those deleted with their thread. */
  private async letGo(): Promise<void> {
    const ended = await this.listAllRuns({ statuses: ENDED });
    ended.sort((a, b) => (b.completedAt?.getTime() ?? 0) - (a.completedAt?.getTime() ?? 0));
    const gone = ended.filter(({ id }, place) => place >= KEPT_ENDED || !this.isKept(id));
    for (const { id } of gone) await this.removeRun(id);
  }

  private isKept(id: string): boolean {
    return existsSync(fileOf(this.folder, id));
  }

  private hold(run: Run): Promise<void> {
    return super.addRun(run);
  }

  private write(run: Run): void {
    const file = fileOf(this.folder, run.id);
    const fd = openSync(`${file}.tmp`, "w", 0o600);
    try {
      writeFileSync(fd, JSON.stringify(run));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(`${file}.tmp`, file);
  }
}

/** Removes ended runs from the queue's files, with what they were asked and answered. The daemon does so for a thread it deletes. */
export function forgetRuns(dataDir: string, ids: Iterable<string>): void {
  for (const id of ids) rmSync(fileOf(folderIn(dataDir), id), { force: true });
}

/** The runs in a folder. What can't be read as one is passed over, and what a crash left half written removed. */
function readRuns(folder: string): Run[] {
  const runs: Run[] = [];
  for (const name of readdirSync(folder)) {
    const file = join(folder, name);
    if (name.endsWith(".tmp")) rmSync(file, { force: true });
    if (!name.endsWith(".json")) continue;
    try {
      const run = JSON.parse(readFileSync(file, "utf8"), (key, value: unknown) => (DATES.has(key) && typeof value === "string" ? new Date(value) : value)) as Run;
      if (fileOf(folder, run.id) === file) runs.push(run);
    } catch {
      continue;
    }
  }
  return runs;
}

const isOver = ({ status }: Run): boolean => ENDED.includes(status);

/** JSON without its long texts: how each begins. */
function shortened(json: string): string {
  try {
    return JSON.stringify(JSON.parse(json, (_, value: unknown) => (typeof value === "string" && value.length > KEPT_CHARS ? `${value.slice(0, KEPT_CHARS)}…` : value)));
  } catch {
    return json;
  }
}
