import { resolve } from "node:path";
import { inside, realOfNearest } from "./paths.js";
import { isSecretPath } from "./permissions.js";
import { OutsideWorkspaceError, type Workspace } from "./workspace.js";

const READS = "Mitt reads in the project, the session's scratch folder, the files it was handed and its skills, and nowhere else.";

/**
 * Where the agent may look: the project, and folders beside it that are the
 * session's own or belong to what it uses, such as its scratch folder, the
 * files it was handed and its skills. Reading there asks nobody. Writing is
 * another matter, and goes by the project alone. In a sandbox it may look
 * anywhere, and nothing there is a secret of the person's.
 */
export class Places {
  /**
   * The folders beside the project, as written and as they really are: a
   * system's temporary folder is often a link. Settled once, so a folder that
   * is swapped for a link while the run works leads nowhere new.
   */
  private readonly beside: ReadonlyArray<string>;

  constructor(readonly ws: Workspace, beside: ReadonlyArray<string> = []) {
    this.beside = ws.sandboxed ? [] : [...new Set(beside.flatMap((folder) => [resolve(folder), realOfNearest(folder)]))];
  }

  /** The absolute path for one the model gave, or an error when it, or what it links to, is in none of these places. */
  async resolve(path: string): Promise<string> {
    const target = resolve(this.ws.root, path);
    if (!this.holds(target)) throw new OutsideWorkspaceError(path, this.beside.length ? READS : undefined);
    return target;
  }

  /** As the model and the person are shown it: relative in the project, whole beside it. */
  display(path: string): string {
    return this.ws.display(path);
  }

  /** Whether a path is in one of the folders beside the project, rather than in the project. */
  isBeside(path: string): boolean {
    return !inside(path, this.ws.root);
  }

  /** Whether a path is a file that may hold credentials, or leads to one. */
  isSecret(path: string): boolean {
    return !this.ws.sandboxed && isSecretPath(resolve(this.ws.root, path), this.beside);
  }

  /** Whether reading it is the person's to allow. What can't be read at all is refused without bothering them. */
  asks(path: string): boolean {
    return this.isSecret(path) && this.holds(resolve(this.ws.root, path));
  }

  private holds(target: string): boolean {
    if (this.ws.sandboxed) return true;
    const folders = [this.ws.root, ...this.beside];
    return [target, realOfNearest(target)].every((path) => folders.some((folder) => inside(path, folder)));
  }
}
