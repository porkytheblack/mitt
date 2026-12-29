import { randomUUID } from "node:crypto";
import { cp, lstat, mkdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, isAbsolute, join, relative, sep } from "node:path";
import { InvalidRequestError } from "mitt-daemon";
import { configuredPath } from "../project/plugins/sources.js";
import { userConfigDir } from "../project/plugins.js";

/*
 * Where the setup methods write: the person's Mitt folder and a project's
 * `.mitt`, and nowhere a link in them would lead. The folders a person
 * lists in their config stay where they are.
 */

/** The full path of a folder a person typed, for something that is `kind`. */
export function folderGiven(typed: string, kind: "plugin" | "kit"): string {
  const path = typed.trim();
  if (!isAbsolute(path) && path !== "~" && !path.startsWith("~/")) throw new InvalidRequestError(`Give the ${kind} folder's full path.`);
  return configuredPath(path);
}

/** A folder as it is written in the config: with `~` under the person's home, so the config still fits on another computer. */
export function asWritten(folder: string): string {
  const home = homedir();
  return folder.startsWith(`${home}/`) ? `~${folder.slice(home.length)}` : folder;
}

const inodeAt = (path: string): Promise<string | undefined> => lstat(path).then(({ dev, ino }) => `${dev}:${ino}`, () => undefined);

/** Makes the folders from `bounds` down to `dir`, and refuses to go through one that is a link. */
export async function ensureFolder(bounds: string, dir: string): Promise<void> {
  // The person's folder holds keys, so a new one is theirs alone. It may be a link itself: that is where they keep it.
  await mkdir(bounds, { recursive: true, mode: 0o700 });
  let at = bounds;
  for (const part of relative(bounds, dir).split(sep).filter(Boolean)) {
    at = join(at, part);
    const found = await lstat(at).catch(() => undefined);
    if (!found) await mkdir(at);
    else if (!found.isDirectory()) throw new InvalidRequestError(`${at} is ${found.isSymbolicLink() ? "a link to somewhere else" : "not a folder"}, so Mitt won't write in it.`);
  }
}

/** Writes a file that isn't there yet, and refuses when something is. */
export async function writeNew(file: string, text: string): Promise<void> {
  try {
    await writeFile(file, text, { flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new InvalidRequestError(`${file} is already there, and Mitt won't write over it.`);
    throw error;
  }
}

/** Replaces a file's text in one step, so nobody reads half of it. */
export async function rewrite(file: string, text: string): Promise<void> {
  const { mode } = await stat(file);
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, text, { flag: "wx", mode });
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

/** Gives a file or folder another name where nothing has that name yet. */
export async function renameTo(from: string, to: string): Promise<void> {
  const there = await inodeAt(to);
  // On a disk that takes `Review` and `review` for one name, what is there is this very one.
  if (there !== undefined && there !== (await inodeAt(from))) throw new InvalidRequestError(`${to} is already there, and Mitt won't write over it.`);
  await rename(from, to);
}

/** Moves a file or a folder, to another disk too: then it is copied whole before the original goes. */
export async function moveTo(from: string, to: string): Promise<void> {
  try {
    await rename(from, to);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
    await cp(from, to, { recursive: true, verbatimSymlinks: true, errorOnExist: true, force: false });
    await rm(from, { recursive: true });
  }
}

/** Moves something to where nothing is yet, and refuses when something is. */
export async function moveToFree(from: string, to: string): Promise<void> {
  if ((await inodeAt(to)) !== undefined) throw new InvalidRequestError(`${to} is already there, and Mitt won't write over it.`);
  await moveTo(from, to);
}

/** Takes something out of use without deleting it: moves it to `removed/` in the person's Mitt folder. Answers where it is. */
export async function putAway(path: string): Promise<string> {
  const home = userConfigDir();
  const removed = join(home, "removed");
  await ensureFolder(home, removed);
  const time = new Date().toISOString().slice(0, 19).replace(/:/g, "-");
  let to = join(removed, `${time}-${basename(path)}`);
  for (let count = 2; (await inodeAt(to)) !== undefined; count++) to = join(removed, `${time}-${count}-${basename(path)}`);
  await moveTo(path, to);
  return to;
}
