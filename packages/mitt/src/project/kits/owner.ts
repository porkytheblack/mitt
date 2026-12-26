import { inside, realOfNearest } from "../paths.js";
import type { Origin } from "../plugins/types.js";
import type { Kit } from "./types.js";

/**
 * Whose a kit's parts are where the agent works. A kit is the person's, so
 * what it brings runs as their own does. One kept in the very folder the
 * agent works in, or around it, is made of files the agent may change: there
 * its parts are the project's, which wait for the person.
 */
export function ownerIn(root: string | undefined, { root: folder }: Pick<Kit, "root">): Origin {
  if (root === undefined) return "user";
  const [kit, project] = [realOfNearest(folder), realOfNearest(root)];
  return inside(kit, project) || inside(project, kit) ? "project" : "user";
}
