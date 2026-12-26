import { findExecutable } from "mitt-daemon";
import type { KitNeed } from "./format.js";

/** A program a kit's work uses, and where it is on this computer, if it is. */
export interface FoundNeed extends KitNeed {
  readonly path?: string;
}

/** Looks for a kit's programs, on the PATH and then where the kit says each may be. None is started. */
export function lookForNeeds(needs: ReadonlyArray<KitNeed>): Promise<FoundNeed[]> {
  return Promise.all(needs.map(async (need) => {
    for (const place of [need.command, ...need.at]) {
      const path = await findExecutable(place);
      if (path) return { ...need, path };
    }
    return need;
  }));
}
