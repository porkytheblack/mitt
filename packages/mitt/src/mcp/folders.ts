import { mkdtemp, realpath } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { FileToHandIn } from "../client/hand-in.js";
import { expandHome, inside, realOfNearest } from "../project/paths.js";
import { SYSTEM_SCRATCH, isProtectedPath, isSecretPath } from "../project/permissions.js";
import { repositoryRoot } from "../project/root.js";
import { dataRoot } from "../state/profile.js";

/** Whether a folder is the person's whole home folder, or holds it. */
const holdsHome = (folder: string): boolean => inside(realOfNearest(homedir()), folder);

/**
 * The folders on this computer that are a driver's to name: the one its
 * server was started in with the repository that is in, and the temporary
 * ones. The server has the person's own rights and may send files to another
 * computer, while what drives it may have fewer, or act on what a web page
 * told it.
 */
export class Folders {
  private saving: Promise<string> | undefined;

  private constructor(
    /** The folder the server was started in; none when that is the person's whole home, or more. */
    readonly start: string | undefined,
    private readonly own: ReadonlyArray<string>,
    /** The temporary ones, as written and as they really are. */
    private readonly scratch: ReadonlyArray<string>,
    /** Where files are that the person handed the driver itself: they may go on to a session. */
    private readonly handed?: string,
  ) {}

  static async from(folder: string, scratch: ReadonlyArray<string> = SYSTEM_SCRATCH, handed?: string): Promise<Folders> {
    const start = await realpath(expandHome(folder)).catch(() => {
      throw new Error(`There is no folder at ${folder}.`);
    });
    if (holdsHome(start)) return new Folders(undefined, [], scratch, handed);
    const repository = await repositoryRoot(start);
    return new Folders(start, repository === undefined || repository === start || holdsHome(repository) ? [start] : [start, repository], scratch, handed);
  }

  /** Them, in words: `in /work/lamp, or in the temporary folder (/tmp)`. */
  get told(): string {
    return [...this.own.map((folder) => `in ${folder}`), `in the temporary folder (${this.scratch[0]})`].join(", or ");
  }

  /** A path as this server's folder has it. */
  absolute(path: string): string {
    const whole = expandHome(path);
    if (isAbsolute(whole)) return resolve(whole);
    if (this.start === undefined) throw new Error(`Give the whole path of ${path}: this server wasn't started in a folder of its own.`);
    return join(this.start, whole);
  }

  /**
   * Whether work may be started in a folder: what is in it is changed without
   * a question then. So not in the temporary folder as a whole, nor in one
   * with a hidden name, such as `.git/hooks`.
   */
  mayWorkIn(folder: string): boolean {
    const real = realOfNearest(folder);
    if (holdsHome(real) || this.scratch.includes(real)) return false;
    return this.holding(real).some((own) => !relative(own, real).split(sep).some((name) => name.startsWith(".")));
  }

  /** A file to hand in, under the name it was given by. */
  file(path: string): FileToHandIn {
    const given = this.absolute(path);
    const real = realOfNearest(given);
    const isTheirs = this.handed !== undefined && inside(real, realOfNearest(this.handed));
    if (!isTheirs && !this.holding(real).length) throw new Error(`${path} isn't handed in: a file is taken only ${this.told}.`);
    if (isSecretPath(given)) throw new Error(`${path} isn't handed in: it may hold credentials.`);
    return { name: basename(given), path: real };
  }

  /** A folder to save results in. */
  folder(path: string): string {
    const given = this.absolute(path);
    const real = realOfNearest(given);
    if (!this.holding(real).length) throw new Error(`Nothing is saved in ${path}: a result is saved only ${this.told}.`);
    // What Mitt, git, CI or an editor goes by isn't a session's to add to.
    if (isSecretPath(given) || this.own.some((own) => isProtectedPath(join(real, "result"), own))) throw new Error(`Nothing is saved in ${path}: other programs go by what is in there.`);
    return real;
  }

  /** A folder for results nobody said where to save: this server's own, that others on this computer can't look into. */
  temporary(): Promise<string> {
    return (this.saving ??= mkdtemp(join(tmpdir(), "mitt-results-")));
  }

  /** Those of them a path is in. Mitt's own files are in none, wherever they are kept. */
  private holding(real: string): string[] {
    return inside(real, realOfNearest(dataRoot())) ? [] : [...this.own, ...this.scratch].filter((folder) => inside(real, folder));
  }
}
