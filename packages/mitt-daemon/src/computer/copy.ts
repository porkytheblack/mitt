import { randomUUID } from "node:crypto";
import { posix } from "node:path";
import { PassThrough, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { Computer, ComputerFiles } from "./computer.js";
import { complaintOf } from "./output.js";

export interface CopyOptions {
  /** Most a file may hold. Past it the copy is given up. */
  readonly maxBytes?: number;
  readonly signal?: AbortSignal;
}

export interface BringOptions extends CopyOptions {
  /** Whether a file or folder stays where it is, by its name. */
  readonly leaveOut?: (name: string) => boolean;
}

/** A file, and the computer it is on. */
export interface FileOn {
  readonly computer: Computer;
  readonly path: string;
}

/** How many files are compared at once, and how many are on their way. */
const COMPARED_AT_ONCE = 256;
const COPIED_AT_ONCE = 8;

/** Most files that are brought of one folder: the nearest to its top. */
const MOST_FILES = 5_000;

/**
 * Writes what a stream brings to a file on a computer, however much it is.
 * Give it a program's output in the same breath as the program starts: what
 * nobody reads by the time a program ends is thrown away.
 */
export async function writeFrom(
  source: Readable,
  computer: Computer,
  path: string,
  { mode, maxBytes = Number.POSITIVE_INFINITY, signal }: CopyOptions & { readonly mode?: number } = {},
): Promise<void> {
  // Read at once, though there is nowhere to write it yet. What goes wrong with it is told by whoever reads on from here.
  const held = new PassThrough();
  pipeline(source, held).catch(() => undefined);
  const line = mode === undefined ? ['cat > "$0"', path] : ['cat > "$0" && chmod "$1" "$0"', path, mode.toString(8)];
  const writer = await computer.start("sh", ["-c", ...line], { input: true }).catch((error) => {
    held.destroy();
    throw error;
  });
  const complaint = complaintOf(writer);
  writer.stdout.resume();
  const counted = async function* (chunks: AsyncIterable<Buffer>) {
    let size = 0;
    for await (const chunk of chunks) {
      size += chunk.length;
      if (size > maxBytes) throw new Error(`It is larger than ${Math.round(maxBytes / 1024 ** 2)} MB.`);
      yield chunk;
    }
  };
  try {
    await pipeline(held, counted, writer.stdin, { signal });
  } catch (error) {
    writer.stop();
    await writer.exited.catch(() => undefined);
    signal?.throwIfAborted();
    // It stopped reading because something was wrong at its end, such as a full disk.
    throw complaint() ? new Error(`Couldn't write ${path}: ${complaint()}`) : error;
  }
  const { code } = await writer.exited;
  if (code !== 0) throw new Error(`Couldn't write ${path}: ${complaint() || `exit code ${code}`}`);
}

/** Copies a file from one computer to another, into folders that are made if they aren't there. Nobody finds half of it. */
export async function copyFile(from: FileOn, to: FileOn, options: CopyOptions = {}): Promise<void> {
  const { files } = to.computer;
  const { mode } = await from.computer.files.stat(from.path);
  await files.mkdir(posix.dirname(to.path), { recursive: true });
  const draft = `${to.path}.${randomUUID()}.part`;
  const reader = await from.computer.start("cat", [from.path]);
  const complaint = complaintOf(reader);
  try {
    await writeFrom(reader.stdout, to.computer, draft, { ...options, mode: mode & 0o777 });
    const { code } = await reader.exited;
    if (code !== 0) throw new Error(`Couldn't read ${from.path}: ${complaint() || `exit code ${code}`}`);
    await files.rename(draft, to.path);
  } catch (error) {
    reader.stop();
    await files.rm(draft, { force: true }).catch(() => undefined);
    throw error;
  }
}

/**
 * Sees to it that a folder is on another computer too, at the same path: brings
 * the files that aren't there, and those that were changed here since. What was
 * changed only there stays as it is. A folder that isn't here is nothing to bring.
 */
export async function bringFolder(folder: string, from: Computer, to: Computer, { leaveOut = () => false, ...options }: BringOptions = {}): Promise<void> {
  const missing = await inBatches(await filesIn(from.files, folder, leaveOut), COMPARED_AT_ONCE, options, async (path) => {
    const [here, there] = await Promise.all([from.files.stat(path), to.files.stat(path).catch(() => undefined)]);
    return there && there.mtimeMs >= here.mtimeMs ? [] : [path];
  });
  await inBatches(missing.flat(), COPIED_AT_ONCE, options, (path) => copyFile({ computer: from, path }, { computer: to, path }, options));
}

/** The files in a folder and below. Links aren't followed: they may lead out of it. */
async function filesIn(files: ComputerFiles, top: string, leaveOut: (name: string) => boolean): Promise<string[]> {
  const found: string[] = [];
  const folders = [top];
  for (const folder of folders) {
    const entries = await files.readdir(folder, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return [];
      throw error;
    });
    for (const entry of entries) {
      if (leaveOut(entry.name)) continue;
      const path = posix.join(folder, entry.name);
      if (entry.isDirectory()) folders.push(path);
      else if (entry.isFile() && found.push(path) === MOST_FILES) return found;
    }
  }
  return found;
}

async function inBatches<T, R>(items: ReadonlyArray<T>, size: number, { signal }: CopyOptions, work: (item: T) => Promise<R>): Promise<R[]> {
  const done: R[] = [];
  for (let start = 0; start < items.length; start += size) {
    signal?.throwIfAborted();
    done.push(...(await Promise.all(items.slice(start, start + size).map(work))));
  }
  return done;
}
