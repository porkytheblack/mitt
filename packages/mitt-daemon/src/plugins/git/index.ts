import { isAbsolute } from "node:path";
import { InvalidRequestError } from "../../errors.js";
import type { DaemonPlugin } from "../../plugin.js";
import { repoStatus } from "./status.js";

export type { RepoStatus, StatusChange, StatusFile } from "./status.js";

/**
 * A workspace's git state for clients to show beside a session: its branch
 * and uncommitted files. It only reads. Method:
 *
 * - `status({ root })`: `{ repository, branch?, upstream?, ahead, behind, files }`.
 */
export function gitPlugin(): DaemonPlugin {
  return {
    name: "git",
    methods: {
      async status(params) {
        const root = (params as { root?: unknown } | null)?.root;
        if (typeof root !== "string" || !isAbsolute(root)) throw new InvalidRequestError('git.status: "root" must be an absolute path.');
        return repoStatus(root);
      },
    },
  };
}
