import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { InvalidRequestError, NotFoundError } from "../../errors.js";
import type { Diff, FileChange } from "../../git/index.js";
import { InTurn } from "../../in-turn.js";
import { pathKey } from "../../names.js";
import type { PluginContext, Turn, TurnEnd } from "../../plugin.js";
import { ShadowRepo } from "./shadow.js";
import { TurnLog, type TurnRecord } from "./turns.js";

/** How much a turn changed: what onTurnEnd reports and `checkpoints.saved` carries. */
export interface CheckpointSummary {
  readonly files: number;
  readonly added: number;
  readonly removed: number;
}

export type UndoResult =
  | { readonly undone: true; readonly files: ReadonlyArray<string> }
  /** Files changed since the turn ended; nothing was written. */
  | { readonly undone: false; readonly conflicts: ReadonlyArray<string> }
  | { readonly undone: false; readonly reason: string };

/** How long a root's turns are kept: the newest `turns`, none older than `days`. */
export interface Retention {
  readonly turns: number;
  readonly days: number;
}

export const DEFAULT_RETENTION: Retention = { turns: 100, days: 30 };

const DAY_MS = 24 * 60 * 60_000;
const TURN_REFS = "refs/mitt/turns/";

/**
 * Snapshots of each workspace root's files around every turn, kept in
 * `<home>/<key of root>/`: the shadow repository in `git/`, the turns in
 * `turns.json`. Work on one root runs one task at a time.
 *
 * A turn that changed nothing isn't recorded: there is nothing to show or
 * undo, and most turns of a conversation only read. Past the retention
 * limits a root's oldest turns are forgotten, and their snapshots with them.
 */
export class Checkpoints {
  /** By workspace root: a snapshot and an undo of one share its shadow index and its files. */
  private readonly lock = new InTurn();
  private readonly repos = new Map<string, Promise<ShadowRepo>>();

  private constructor(
    private readonly context: PluginContext,
    /** An empty folder: the shadow repositories' hooks path, so no hook ever runs. */
    private readonly hooks: string,
    private readonly retention: Retention,
  ) {}

  static async open(context: PluginContext, retention: Retention = DEFAULT_RETENTION): Promise<Checkpoints> {
    const hooks = join(context.home, "no-hooks");
    await mkdir(hooks, { recursive: true });
    return new Checkpoints(context, hooks, retention);
  }

  /** Snapshots the root before a turn. A resumed run keeps the snapshot from its first start. */
  begin(turn: Turn): Promise<void> {
    const root = resolve(turn.workspace.root);
    return this.lock.run(root, async () => {
      const ref = turnRef(turn.runId, "before");
      const repo = await this.repo(root);
      if (await repo.read(ref)) return;
      await repo.setRef(ref, (await repo.snapshot()).commit);
    });
  }

  /** Snapshots the root after a turn and records what changed, or returns undefined when nothing did. */
  end(turn: TurnEnd): Promise<CheckpointSummary | undefined> {
    const root = resolve(turn.workspace.root);
    const { runId, threadId } = turn;
    return this.lock.run(root, async () => {
      const repo = await this.repo(root);
      const before = await repo.read(turnRef(runId, "before"));
      if (!before) return undefined;
      const after = await repo.snapshot(before.skipped);
      const files = await repo.compare(before.commit, after.commit).files();
      const log = this.log(root);
      if (files.length === 0) {
        await repo.deleteRef(turnRef(runId, "before"));
        await repo.deleteRef(turnRef(runId, "after"));
        await log.remove(runId);
        return undefined;
      }
      await repo.setRef(turnRef(runId, "after"), after.commit);
      await log.save({
        runId,
        threadId,
        root,
        before: before.commit,
        after: after.commit,
        startedAt: before.at,
        endedAt: after.at,
        status: turn.status,
        files,
      });
      await this.forgetOld(repo, log);
      const summary = summarise(files);
      this.context.emit({ type: "checkpoints.saved", data: { runId, threadId, root, ...summary }, runId, conversationId: threadId });
      return summary;
    });
  }

  /**
   * Forgets the root's turns past the retention limits, and the snapshots
   * of turns a daemon that stopped mid-turn never ended. Called with the
   * root's lock held, so no turn of this root is being recorded meanwhile.
   */
  private async forgetOld(repo: ShadowRepo, log: TurnLog): Promise<void> {
    const cutoff = Date.now() - this.retention.days * DAY_MS;
    const newestFirst = (await log.all()).sort((a, b) => b.endedAt.localeCompare(a.endedAt));
    const kept = new Set(newestFirst.filter((turn, index) => index < this.retention.turns && Date.parse(turn.endedAt) >= cutoff).map((turn) => turn.runId));
    const forgotten = new Set(newestFirst.filter((turn) => !kept.has(turn.runId)).map((turn) => turn.runId));

    for (const ref of await repo.refs(TURN_REFS)) {
      const runId = ref.slice(TURN_REFS.length, ref.lastIndexOf("/"));
      if (kept.has(runId)) continue;
      // An unrecorded turn may still be running: its snapshot goes only once it is too old to be.
      if (!forgotten.has(runId) && Date.parse((await repo.read(ref))?.at ?? "") >= cutoff) continue;
      await repo.deleteRef(ref);
      forgotten.add(runId);
    }
    if (forgotten.size === 0) return;
    await log.removeAll(forgotten);
    await repo.collectGarbage();
  }

  /** Where a root's snapshots and turns are. */
  folderOf(root: string): string {
    return this.store(resolve(root));
  }

  /** The thread is gone: its turns in a root it shared with others go, and their snapshots. */
  forgetThread(root: string, threadId: string): Promise<void> {
    const at = resolve(root);
    return this.lock.run(at, async () => {
      const log = this.log(at);
      const its = (await log.all()).filter((turn) => turn.threadId === threadId).map(({ runId }) => runId);
      if (its.length === 0) return;
      const repo = await this.repo(at);
      for (const runId of its) for (const phase of ["before", "after"] as const) await repo.deleteRef(turnRef(runId, phase));
      await log.removeAll(new Set(its));
      await repo.collectGarbage({ now: true });
    });
  }

  /** A root is gone, and what there is of it here is about to go. */
  close(root: string): Promise<void> {
    const at = resolve(root);
    return this.lock.run(at, async () => void this.repos.delete(at));
  }

  /** The root's recorded turns, newest first. */
  async list(root: string, threadId?: string): Promise<TurnRecord[]> {
    const turns = await this.log(root).all();
    return turns
      .filter((turn) => threadId === undefined || turn.threadId === threadId)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt) || b.endedAt.localeCompare(a.endedAt));
  }

  async diff(root: string, runId: string, path: string | undefined, signal?: AbortSignal): Promise<Diff> {
    const turn = await this.find(root, runId);
    return (await this.repo(root)).compare(turn.before, turn.after).diff(path, signal);
  }

  /**
   * Puts the files a turn changed back as they were before it. When any of
   * them changed again since the turn ended, nothing is written unless `force`.
   */
  undo(root: string, runId: string, force: boolean): Promise<UndoResult> {
    return this.lock.run(root, async () => {
      const turn = await this.find(root, runId);
      if (turn.undoneAt) return { undone: false, reason: `This turn was already undone, at ${turn.undoneAt}.` };
      const repo = await this.repo(root);
      const conflicts = await repo.differing(turn.after, turn.files);
      if (conflicts.length > 0 && !force) return { undone: false, conflicts };
      await repo.restore(turn.before, turn.files);
      await this.log(root).save({ ...turn, undoneAt: new Date().toISOString() });
      const files = turn.files.map((file) => file.path);
      this.context.emit({ type: "checkpoints.undone", data: { runId, threadId: turn.threadId, root, files }, runId, conversationId: turn.threadId });
      return { undone: true, files };
    });
  }

  private async find(root: string, runId: string): Promise<TurnRecord> {
    const turn = await this.log(root).find(runId);
    if (!turn) throw new NotFoundError(`No checkpoint for run ${runId} in ${root}: it never started there, or it changed nothing.`);
    return turn;
  }

  private repo(root: string): Promise<ShadowRepo> {
    let repo = this.repos.get(root);
    if (!repo) {
      repo = ShadowRepo.open(join(this.store(root), "git"), root, this.hooks);
      // A repository that failed to open is tried again next time.
      repo.catch(() => this.repos.delete(root));
      this.repos.set(root, repo);
    }
    return repo;
  }

  private log(root: string): TurnLog {
    return new TurnLog(join(this.store(root), "turns.json"));
  }

  private store(root: string): string {
    return join(this.context.home, pathKey(root));
  }
}

/** Run ids name refs, so they must be one safe ref component. */
const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;

function turnRef(runId: string, phase: "before" | "after"): string {
  if (!RUN_ID.test(runId) || runId.includes("..") || runId.endsWith(".lock") || runId.endsWith(".")) {
    throw new InvalidRequestError(`Run id "${runId}" can't name a checkpoint: use letters, digits, "-", "_" and ".".`);
  }
  return `refs/mitt/turns/${runId}/${phase}`;
}

function summarise(files: ReadonlyArray<FileChange>): CheckpointSummary {
  return {
    files: files.length,
    added: files.reduce((sum, file) => sum + file.added, 0),
    removed: files.reduce((sum, file) => sum + file.removed, 0),
  };
}
