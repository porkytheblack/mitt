import { readdir, realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import type { Places } from "./places.js";

/** What git, packages and tools leave in a folder, which nobody means when they ask for it. */
const NOT_MEANT = new Set([".git", "node_modules", ".venv", "__pycache__", ".DS_Store"]);

export interface FolderFiles {
  /** Each by its path in the folder, with where it really is. */
  readonly files: ReadonlyArray<{ readonly name: string; readonly path: string }>;
  /** What was left out, each with why. */
  readonly left: ReadonlyArray<string>;
}

/**
 * The files of a folder that goes somewhere else whole, into a zip say.
 * Files that may hold credentials stay, and so does what a link brings in from
 * elsewhere: what is sent is what is in the folder. A link to a file the agent
 * may read is sent as that file.
 */
export async function folderFiles(places: Places, folder: string): Promise<FolderFiles> {
  const files: Array<{ name: string; path: string }> = [];
  const left: string[] = [];

  const visit = async (dir: string, within: string): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const path = join(dir, entry.name);
      const name = `${within}${entry.name}`;
      if (NOT_MEANT.has(entry.name)) {
        if (entry.isDirectory()) left.push(name);
      } else if (places.isSecret(path)) left.push(`${name} (it may hold credentials)`);
      else if (entry.isDirectory()) await visit(path, `${name}/`);
      else if (entry.isFile()) files.push({ name, path });
      else if (entry.isSymbolicLink()) {
        const target = await linkedFile(places, path);
        if ("path" in target) files.push({ name, path: target.path });
        else left.push(`${name} (${target.problem})`);
      }
    }
  };

  await visit(folder, "");
  return { files, left };
}

async function linkedFile(places: Places, link: string): Promise<{ readonly path: string } | { readonly problem: string }> {
  try {
    await places.resolve(link);
  } catch {
    return { problem: "a link that leads elsewhere" };
  }
  const path = await realpath(link).catch(() => undefined);
  if (path === undefined) return { problem: "a link to nothing" };
  return (await stat(path)).isFile() ? { path } : { problem: "a link to a folder" };
}
