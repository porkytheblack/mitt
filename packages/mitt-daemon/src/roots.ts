import { mkdir, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { InvalidRequestError, ReservedError } from "./errors.js";
import { slugify } from "./git/index.js";

/** How a project's folder may be chosen. */
export interface Opening {
  /** Makes the folder when it isn't there. */
  readonly create?: boolean;
  /**
   * Only one that is a project already or, with `create`, one this makes,
   * where anyone sees it and no other program looks; anything else is a 403. For whoever may not
   * choose among all the folders there are: who has work done in one can
   * have what is in it read and changed.
   */
  readonly knownOnly?: boolean;
}

/** The folder a client means, as the disk has it. */
export async function rootOf(given: string, { create, knownOnly }: Opening, isKnown: (root: string) => Promise<boolean>): Promise<string> {
  const dir = fromHome(given);
  if (!isAbsolute(dir)) throw new InvalidRequestError("A project root must be an absolute path.");
  if (knownOnly) return knownOrNew(dir, create, isKnown);
  if (create) await makeFolder(dir);
  const root = await realpath(dir).catch(() => {
    throw new InvalidRequestError(`${dir} doesn't exist.`);
  });
  if (!(await stat(root)).isDirectory()) throw new InvalidRequestError(`${root} is not a directory.`);
  return root;
}

/** `~/work` is in the home of whoever runs the daemon: a client on another machine can't know where that is. */
const fromHome = (path: string): string => (path === "~" || path.startsWith("~/") ? join(homedir(), path.slice(1)) : path);

/** Makes a folder and those above it, and says whether there was anything to make. */
async function makeFolder(dir: string): Promise<boolean> {
  const first = await mkdir(dir, { recursive: true }).catch((error: NodeJS.ErrnoException) => {
    throw new InvalidRequestError(`${dir} can't be made: ${error.code === "EEXIST" || error.code === "ENOTDIR" ? "there is a file in its place" : (error.code ?? error.message)}.`);
  });
  return first !== undefined;
}

/**
 * Makes a folder in `parent` for work that was given none, called after what
 * the work is about. Never one that is there already, whatever is in it.
 */
export async function newFolder(parent: string, about: string): Promise<string> {
  const name = slugify(about) || "work";
  await makeFolder(parent);
  for (let nth = 1; ; nth++) {
    const dir = join(parent, nth === 1 ? name : `${name}-${nth}`);
    try {
      await mkdir(dir);
      return await realpath(dir);
    } catch (error) {
      const { code, message } = error as NodeJS.ErrnoException;
      if (code !== "EEXIST") throw new InvalidRequestError(`${dir} can't be made: ${code ?? message}.`);
    }
  }
}

async function knownOrNew(dir: string, create: boolean | undefined, isKnown: (root: string) => Promise<boolean>): Promise<string> {
  const root = await whereItIs(resolve(dir));
  if (await isKnown(root)) return root;
  const reserved = new ReservedError(`${dir} is no project here yet, and only the person can make it one.`);
  if (!create) throw reserved;
  const why = whyTheirs(root, await whereItIs(homedir()));
  if (why) throw new ReservedError(`${dir} ${why}: only the person can have a project made there.`);
  if (!(await makeFolder(root))) throw reserved;
  return root;
}

/** Where a path leads, through its links. What isn't there yet comes after the nearest part that is. */
async function whereItIs(path: string): Promise<string> {
  const above = dirname(path);
  return realpath(path).catch(async () => (above === path ? path : join(await whereItIs(above), basename(path))));
}

/** Folders of a home where macOS and shells look for programs to run. Often they aren't there yet. */
const LOOKED_INTO = new Set(["library", "bin"]);

/** Why only the person can have a folder made at a path, if so. Where the home folder itself is says nothing. */
function whyTheirs(path: string, home: string): string | undefined {
  const names = relative(home, path).split(sep);
  const inHome = names[0] !== "..";
  if ((inHome ? names : path.split(sep)).some((name) => name.startsWith("."))) return "has a hidden name in its path";
  return inHome && LOOKED_INTO.has(names[0]!.toLowerCase()) ? "is where other programs look for what to run" : undefined;
}
