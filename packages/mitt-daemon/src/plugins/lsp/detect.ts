import type { Dirent } from "node:fs";
import { readdir } from "node:fs/promises";
import { extname, join } from "node:path";
import type { ResolvedServer } from "./config.js";

/**
 * What sits at a workspace's root and one level below it: enough to tell its
 * languages apart without walking the tree, which in a big repo would cost
 * more than the answer is worth.
 */
export interface WorkspaceSurvey {
  /** Names of the entries at the root. */
  readonly rootNames: ReadonlySet<string>;
  /** Extensions (lowercase, with the dot) of files at the root or one level down. */
  readonly extensions: ReadonlySet<string>;
}

/** Folders whose files say nothing about the project's own languages. */
const SKIPPED = new Set(["node_modules"]);

export async function surveyWorkspace(root: string): Promise<WorkspaceSurvey> {
  const top = await entries(root);
  const below = await Promise.all(
    top
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith(".") && !SKIPPED.has(entry.name))
      .map((entry) => entries(join(root, entry.name))),
  );
  const extensions = new Set<string>();
  for (const entry of [top, ...below].flat()) {
    if (entry.isFile() && extname(entry.name)) extensions.add(extname(entry.name).toLowerCase());
  }
  return { rootNames: new Set(top.map((entry) => entry.name)), extensions };
}

/** A server applies when one of its root markers is at the root, or the survey found a file it checks. */
export function serverApplies(server: ResolvedServer, survey: WorkspaceSurvey): boolean {
  return server.rootMarkers.some((marker) => survey.rootNames.has(marker))
    || [...server.extensions].some((extension) => survey.extensions.has(extension));
}

async function entries(dir: string): Promise<Dirent[]> {
  return readdir(dir, { withFileTypes: true }).catch(() => []);
}
