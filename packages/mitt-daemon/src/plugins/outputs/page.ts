import { constants } from "node:fs";
import { chmod, copyFile, lstat, mkdir, stat } from "node:fs/promises";
import { dirname, join, posix } from "node:path";
import { InvalidRequestError, NotFoundError } from "../../errors.js";
import type { ZipEntry } from "./zip.js";

/*
 * A folder can be a web page with all it needs: its styles, scripts and
 * pictures. Beside the zip it is kept laid out, so a client can show it.
 */

/** The page a folder opens with, by its path in there: `index.html`, or the only page at its top. */
export function pageAmong(files: ReadonlyArray<Pick<ZipEntry, "name">>): string | undefined {
  const pages = files.map(({ name }) => name).filter((name) => /^[^/]+\.html?$/i.test(name));
  return pages.find((name) => /^index\.html?$/i.test(name)) ?? (pages.length === 1 ? pages[0] : undefined);
}

/** Lays the files out in a folder of their own. A copy takes no room where the disk can make a clone. */
export async function layOut(files: ReadonlyArray<ZipEntry>, folder: string, signal?: AbortSignal): Promise<void> {
  await mkdir(folder, { mode: 0o700 });
  for (const { name, path } of files) {
    signal?.throwIfAborted();
    if (!(await lstat(path)).isFile()) throw new InvalidRequestError(`${name} isn't a file.`);
    const target = join(folder, name);
    await mkdir(dirname(target), { recursive: true, mode: 0o700 });
    await copyFile(path, target, constants.COPYFILE_FICLONE);
    await chmod(target, 0o600);
  }
}

/** What a browser asks of the page by a path: a file, or the `index.html` of a folder. */
export async function fileAt(folder: string, page: string, path: string): Promise<{ readonly path: string; readonly name: string }> {
  // From the top, so ".." leads nowhere else; and what is laid out holds no links.
  const name = posix.normalize(`/${path}`).slice(1);
  const nothing = new NotFoundError(`The page has no ${JSON.stringify(path)}.`);
  if (name.includes("\0") || name.includes("\\")) throw nothing;
  const wanted = name === "" ? page : name.endsWith("/") ? `${name}index.html` : name;
  const found = await stat(join(folder, wanted)).catch(() => undefined);
  if (!found?.isFile()) throw nothing;
  return { path: join(folder, wanted), name: wanted };
}
