import type { DaemonPlugin, Workspace } from "../../plugin.js";
import { Checkpoints, DEFAULT_RETENTION, type Retention } from "./checkpoints.js";
import { diffParams, listParams, undoParams } from "./params.js";

export { DEFAULT_RETENTION, type CheckpointSummary, type Retention, type UndoResult } from "./checkpoints.js";
export type { FileChange, FileChangeKind } from "../../git/index.js";
export type { TurnRecord } from "./turns.js";

/**
 * Snapshots of a workspace's files around each turn, so a person can see what
 * a turn changed and undo it. Methods:
 *
 * - `list({ root, threadId? })`: the root's turns that changed files, newest first;
 * - `diff({ root, runId, path? })`: `{ diff, truncated }`, the turn's unified diff;
 * - `undo({ root, runId, force? })`: puts the turn's files back as they were before it.
 *
 * Each root keeps its newest `retention.turns` turns from the last
 * `retention.days` days (100 and 30 unless set).
 */
export function checkpointsPlugin(options: { readonly retention?: Partial<Retention> } = {}): DaemonPlugin {
  const retention = { ...DEFAULT_RETENTION, ...options.retention };
  if (!(Number.isInteger(retention.turns) && retention.turns >= 1 && retention.days > 0)) {
    throw new Error("checkpoints retention needs at least one turn and more than zero days.");
  }
  let checkpoints: Checkpoints | undefined;
  const started = (): Checkpoints => {
    if (!checkpoints) throw new Error("The checkpoints plugin hasn't started.");
    return checkpoints;
  };
  return {
    name: "checkpoints",
    async start(context) {
      checkpoints = await Checkpoints.open(context, retention);
    },
    // Whoever gives a thread a computer of its own sees to its code too.
    async onTurnStart(turn) {
      if (!turn.workspace.elsewhere) await started().begin(turn);
    },
    async onTurnEnd(turn) {
      if (turn.workspace.elsewhere) return undefined;
      const summary = await started().end(turn);
      return summary && { checkpoint: summary };
    },
    async keeps(workspace) {
      return isShared(workspace) ? [] : [{ path: started().folderOf(workspace.root) }];
    },
    async release(workspace) {
      const { root, threadId } = workspace;
      if (threadId && isShared(workspace)) await started().forgetThread(root, threadId);
      else await started().close(root);
    },
    methods: {
      async list(params) {
        const { root, threadId } = listParams(params);
        return started().list(root, threadId);
      },
      async diff(params, call) {
        const { root, runId, path } = diffParams(params);
        return started().diff(root, runId, path, call.signal);
      },
      async undo(params) {
        const { root, runId, force } = undoParams(params);
        return started().undo(root, runId, force);
      },
    },
  };
}

/** Whether a thread's files are its project's, whose other threads' turns are among its own. */
const isShared = ({ threadId, root, projectRoot, elsewhere }: Workspace): boolean => elsewhere === true || (threadId !== undefined && root === projectRoot);
