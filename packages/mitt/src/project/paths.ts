import { lstatSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve, sep } from "node:path";

/** Whether a path is a folder or something in it, by their names alone: resolve links first where they matter. */
export const inside = (path: string, folder: string): boolean => path === folder || path.startsWith(folder.endsWith(sep) ? folder : folder + sep);

/** A path with the `~` it may start with written out, as a shell would have done. */
export const expandHome = (path: string, home = homedir()): string => (path === "~" || path.startsWith("~/") ? join(home, path.slice(1)) : path);

export function exists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/** Where a path really is; the path itself when nothing is there. */
export function realOrSelf(path: string): string {
  try {
    // The native call resolves `link/..` the way the kernel does, after the link.
    return realpathSync.native(path);
  } catch {
    return resolve(path);
  }
}

/**
 * The real path of the nearest part that exists, with the rest appended. The
 * path is walked as written, so `link/../x` goes through the link first.
 */
export function realOfNearest(path: string): string {
  let head = isAbsolute(path) ? path : resolve(path);
  const rest: string[] = [];
  for (;;) {
    try {
      return join(realpathSync.native(head || "/"), ...rest.reverse());
    } catch {
      const cut = head.lastIndexOf("/");
      if (cut < 0 || head === "/") return resolve(path);
      rest.push(head.slice(cut + 1));
      head = head.slice(0, cut);
    }
  }
}
