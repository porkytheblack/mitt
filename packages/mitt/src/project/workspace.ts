import { dirname, relative, resolve } from "node:path";
import type { Computer, ComputerFiles } from "mitt-daemon/computer";
import { agentsComputer } from "./computer.js";
import { inside } from "./paths.js";
import { folderRules, sandboxRules, type Rules } from "./rules.js";

/**
 * Where Mitt works: one directory, usually a git checkout, the computer it
 * is on, and what goes there without asking.
 */
export class Workspace {
  private constructor(
    readonly root: string,
    /** The computer its files are on and its commands run on. */
    readonly computer: Computer,
    /** A machine of the session's own: nothing on it is the person's, and all of it is there for the agent to use. */
    readonly sandboxed: boolean,
    readonly rules: Rules,
  ) {}

  /** A project on this computer, or a worktree of one. */
  static async open(root: string): Promise<Workspace> {
    const real = await agentsComputer.files.realpath(root);
    return new Workspace(real, agentsComputer, false, folderRules(real));
  }

  /** A copy of a project on a machine that was made for the session. */
  static sandbox(root: string, computer: Computer): Workspace {
    return new Workspace(root, computer, true, sandboxRules);
  }

  get files(): ComputerFiles {
    return this.computer.files;
  }

  /**
   * The absolute path for one the model wants to write. On the person's
   * computer that is in the project, through symlinks too, or an error; in a
   * sandbox it is anywhere.
   */
  async resolve(path: string): Promise<string> {
    const target = resolve(this.root, path);
    if (this.sandboxed) return target;
    if (!inside(target, this.root)) throw new OutsideWorkspaceError(path);
    // The nearest part that exists decides where a symlink really points.
    let existing = target;
    for (;;) {
      try {
        const real = await this.files.realpath(existing);
        if (!inside(real, this.root)) throw new OutsideWorkspaceError(path);
        return target;
      } catch (error) {
        if (error instanceof OutsideWorkspaceError) throw error;
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        const parent = dirname(existing);
        if (parent === existing) return target;
        existing = parent;
      }
    }
  }

  /** A path as the model and the person are shown it: relative in the project, whole outside of it. */
  display(path: string): string {
    return inside(path, this.root) ? relative(this.root, path) || "." : path;
  }
}

export class OutsideWorkspaceError extends Error {
  constructor(path: string, reach = "Mitt only reads and writes inside the project root.") {
    super(`${path} is outside the project. ${reach}`);
    this.name = "OutsideWorkspaceError";
  }
}
