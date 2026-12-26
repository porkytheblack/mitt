import { access, readdir, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { InvalidRequestError } from "./errors.js";

export interface Folder {
  readonly name: string;
  readonly path: string;
  /** A git repository or a folder the daemon already has as a project: likely what the person is looking for. */
  readonly project: boolean;
}

export interface FolderListing {
  readonly path: string;
  /** Unset at the file system's root. */
  readonly parent?: string;
  readonly folders: ReadonlyArray<Folder>;
  /** Set when the folder held more than the listing shows. */
  readonly truncated?: true;
}

/** Past this many, a listing is cut: a folder that large is no place to browse for a project. */
const MAX_FOLDERS = 1000;

/**
 * The folders in a folder, so a client can find a project to open on the
 * daemon's machine. Names only: no files, nothing read inside them. Hidden
 * folders stay out, as a file picker leaves them out.
 */
export async function listFolders(path: string | undefined, isProject: (root: string) => boolean): Promise<FolderListing> {
  const requested = path ?? homedir();
  if (!isAbsolute(requested)) throw new InvalidRequestError("path must be an absolute path.");
  const dir = await realpath(requested).catch(() => {
    throw new InvalidRequestError(`${requested} doesn't exist.`);
  });
  if (!(await stat(dir)).isDirectory()) throw new InvalidRequestError(`${dir} is not a folder.`);

  const entries = await readdir(dir, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    throw new InvalidRequestError(`${dir} can't be read (${error.code ?? error.message}).`);
  });
  const names: string[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    if (entry.isDirectory() || (entry.isSymbolicLink() && (await stat(join(dir, entry.name)).then((info) => info.isDirectory(), () => false)))) {
      names.push(entry.name);
    }
  }
  names.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true }));
  const shown = names.slice(0, MAX_FOLDERS);
  const folders = await Promise.all(
    shown.map(async (name) => {
      const folder = join(dir, name);
      const repository = await access(join(folder, ".git")).then(() => true, () => false);
      return { name, path: folder, project: repository || isProject(folder) };
    }),
  );
  const parent = dirname(dir);
  return { path: dir, ...(parent !== dir ? { parent } : {}), folders, ...(names.length > shown.length ? { truncated: true as const } : {}) };
}
