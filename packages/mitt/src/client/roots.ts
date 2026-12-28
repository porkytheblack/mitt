import { realpath } from "node:fs/promises";
import { resolve } from "node:path";
import type { DaemonClient } from "mitt-daemon/client";
import { expandHome } from "../project/paths.js";
import { findProjectRoot } from "../project/root.js";

/**
 * The folder of the project a path on this computer means: that very folder
 * when it is a project already, or isn't there yet; else the repository it is
 * in, as for a command run there.
 */
export async function rootHere(daemon: DaemonClient, path: string): Promise<string> {
  const folder = resolve(expandHome(path));
  const real = await realpath(folder).catch(() => undefined);
  if (real === undefined) return folder;
  return (await daemon.instances()).some(({ root }) => root === real) ? real : findProjectRoot(real);
}
