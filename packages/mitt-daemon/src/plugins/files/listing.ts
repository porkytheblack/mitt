import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { nulFields, READ_ONLY, runGit } from "../../git/index.js";

/** What is in a folder, by path relative to it with `/` between names. */
export interface Listing {
  readonly files: ReadonlyArray<string>;
  readonly folders: ReadonlyArray<string>;
  /** The folder holds more than was listed. */
  readonly truncated: boolean;
}

/** Most files listed. A repository this large is still searched in a fraction of a second. */
const MAX_FILES = 100_000;
/** Most files a walk finds: without git nothing says which folders matter, and the folder may be a whole disk. */
const MAX_WALKED = 20_000;
const MAX_GIT_BYTES = 32 * 1024 * 1024;

/** Folders that hold what was installed or built, not what someone wrote. */
const SKIPPED = new Set([
  ".git", ".hg", ".svn", "node_modules", "bower_components", ".next", ".nuxt", ".svelte-kit", ".turbo", ".cache", ".parcel-cache",
  "dist", "build", "out", "target", "coverage", ".venv", "venv", "__pycache__", ".tox", ".mypy_cache", ".pytest_cache", ".gradle", "Pods", ".terraform",
]);

/**
 * A folder's files: those git tracks or would track, else those a walk finds.
 * Git lists nothing for a folder its repository ignores, so what is there is
 * walked then too.
 */
export async function listFiles(root: string): Promise<Listing> {
  return (await gitFiles(root)) ?? (await walkFiles(root));
}

async function gitFiles(root: string): Promise<Listing | undefined> {
  const listed = await runGit([...READ_ONLY, "ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root, maxBytes: MAX_GIT_BYTES });
  if (listed.exitCode !== 0 && !listed.truncated) return undefined;
  const fields = nulFields(listed.stdout);
  // Output cut short ends in the middle of a path.
  if (listed.truncated) fields.pop();
  // A file with a merge conflict is listed once per side.
  const paths = [...new Set(fields)];
  if (paths.length === 0) return undefined;
  // A repository inside this one, which git doesn't look into, is listed as a folder: `vendor/lib/`.
  const files = paths.filter((path) => !path.endsWith("/"));
  const nested = paths.filter((path) => path.endsWith("/")).map((path) => path.slice(0, -1));
  const shown = files.slice(0, MAX_FILES);
  return { files: shown, folders: [...new Set([...foldersOf([...shown, ...nested]), ...nested])], truncated: listed.truncated || files.length > shown.length };
}

/** Every folder on the way to these paths. */
function foldersOf(paths: ReadonlyArray<string>): Set<string> {
  const folders = new Set<string>();
  for (const path of paths) {
    // Upwards until one that is known: its own parents are too.
    for (let end = path.lastIndexOf("/"); end > 0; end = path.lastIndexOf("/", end - 1)) {
      const folder = path.slice(0, end);
      if (folders.has(folder)) break;
      folders.add(folder);
    }
  }
  return folders;
}

/** Level by level, so what is near the top is found first when there is too much. Links aren't followed: they can lead back. */
async function walkFiles(root: string): Promise<Listing> {
  const files: string[] = [];
  const folders: string[] = [];
  let level = [""];
  while (level.length > 0) {
    const next: string[] = [];
    for (const folder of level) {
      // One that can't be read is left out, not a reason to find nothing.
      const entries = await readdir(join(root, folder), { withFileTypes: true }).catch(() => []);
      for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
        const path = folder ? `${folder}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          if (SKIPPED.has(entry.name)) continue;
          folders.push(path);
          next.push(path);
        } else if (files.push(path) >= MAX_WALKED) {
          return { files, folders, truncated: true };
        }
      }
    }
    level = next;
  }
  return { files, folders, truncated: false };
}
