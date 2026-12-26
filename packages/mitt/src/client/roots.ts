import { realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { DaemonClient } from "mitt-daemon/client";
import { findProjectRoot } from "../project/root.js";

/** A path as it is written in a program or a tool's input, where no shell has looked at the `~`. */
export const fromHome = (path: string): string => (path === "~" || path.startsWith("~/") ? join(homedir(), path.slice(1)) : path);

/**
 * The folder of the project a path on this computer means: that very folder
 * when it is a project already, or isn't there yet; else the repository it is
 * in, as for a command run there.
 */
export async function rootHere(daemon: DaemonClient, path: string): Promise<string> {
  const folder = resolve(fromHome(path));
  const real = await realpath(folder).catch(() => undefined);
  if (real === undefined) return folder;
  return (await daemon.instances()).some(({ root }) => root === real) ? real : findProjectRoot(real);
}
