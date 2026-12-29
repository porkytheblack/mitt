import { isAbsolute, resolve } from "node:path";
import type { DaemonPlugin } from "../../plugin.js";
import { Worktrees } from "./worktrees.js";
import { InvalidRequestError } from "../../errors.js";

export type { Removal, WorktreeRecord, WorktreeSummary } from "./worktrees.js";

/**
 * A thread's own git worktree, so two threads can change one project at once.
 * Provisions kind "worktree". Methods:
 *
 * - `list({ projectRoot })`: the worktrees this plugin made for the project;
 * - `remove({ root })`: removes one, as releasing its thread would.
 */
export function worktreesPlugin(): DaemonPlugin {
  let worktrees: Worktrees | undefined;
  const started = (): Worktrees => {
    if (!worktrees) throw new Error("The worktrees plugin hasn't started.");
    return worktrees;
  };
  return {
    name: "worktrees",
    async start(context) {
      worktrees = await Worktrees.open(context);
    },
    async provision(request) {
      return started().provision(request);
    },
    keeps: async ({ root }) => started().keeps(root),
    async release(workspace) {
      await started().release(workspace);
    },
    branchOf: async ({ root }) => started().branchOf(root),
    methods: {
      async list(params) {
        return started().list(absolutePath("list", params, "projectRoot"));
      },
      async remove(params) {
        return started().remove(absolutePath("remove", params, "root"));
      },
    },
  };
}

/** Reads the one param these methods take: an absolute path. Params come over HTTP, so anything may arrive. */
function absolutePath(method: string, params: unknown, key: string): string {
  const value = typeof params === "object" && params !== null ? (params as Readonly<Record<string, unknown>>)[key] : undefined;
  if (typeof value !== "string" || !isAbsolute(value)) {
    throw new InvalidRequestError(`worktrees.${method}: "${key}" must be an absolute path, as in { "${key}": "/path/to/project" }.`);
  }
  return resolve(value);
}
