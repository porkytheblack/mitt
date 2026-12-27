import { outputOf, type Computer } from "mitt-daemon/computer";
import { agentsComputer } from "../computer.js";
import type { KitNeed } from "./format.js";

/** A program a kit's work uses, and where it is on the computer the work is done on, if it is. */
export interface FoundNeed extends KitNeed {
  readonly path?: string;
}

/** Looks for a kit's programs, on the PATH and then where the kit says each may be. None is started. */
export function lookForNeeds(needs: ReadonlyArray<KitNeed>, computer: Computer = agentsComputer): Promise<FoundNeed[]> {
  return Promise.all(needs.map(async (need) => {
    const path = await firstProgram(computer, [need.command, ...need.at]);
    return path ? { ...need, path } : need;
  }));
}

/** The path of the first of these that is a program there: a name on the PATH, or a path. */
async function firstProgram(computer: Computer, places: ReadonlyArray<string>): Promise<string | undefined> {
  const bash = await computer.start("bash", ["-c", 'for place; do type -P -- "$place" && break; done', "bash", ...places], { cwd: "/" });
  return (await outputOf(bash)).stdout.split("\n")[0] || undefined;
}
