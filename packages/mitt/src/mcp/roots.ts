import type { ChooseRoot } from "../client/mitt.js";
import { rootHere } from "../client/roots.js";
import type { Folders } from "./folders.js";

/**
 * Where a driver may have work done. Edits in a project ask nobody, so one
 * that may not answer for the person chooses among their projects and the
 * folders that are its own to name; the daemon refuses it any other.
 */
export interface Roots {
  readonly choose: ChooseRoot;
  /** Which folders those are, and how it comes to others: told before it starts anything, and when it is refused one. */
  readonly told: string;
}

/** Who may answer for the person may also choose any folder. */
const ANY = "mitt_start takes any folder.";
const only = (folders: string): string =>
  `mitt_start takes the projects Mitt knows, and ${folders}. To have work done in another, your user opens it in Mitt once, which makes it a project, or starts this server with --approve.`;

/** On this computer. */
export function rootsHere(folders: Folders, approve: boolean): Roots {
  return {
    told: approve ? ANY : only(`a folder ${folders.told}`),
    async choose(daemon, path, create) {
      const folder = folders.absolute(path);
      const root = await rootHere(daemon, folder);
      if (approve) return { root, create };
      // Its repository may be the whole home folder, for who keeps their settings in one.
      const own = [root, folder].find((one) => folders.mayWorkIn(one));
      return own === undefined ? { root, knownOnly: true } : { root: own, create };
    },
  };
}

/** On another computer, where `given` is the folder the person named when they set this up. */
export function rootsThere(given: string | undefined, approve: boolean): Roots {
  return {
    told: approve ? ANY : only(`${given ? `${given}, and ` : ""}with "create" a new folder, which it makes there`),
    choose: async (_daemon, path, create) => ({ root: path, create, ...(approve || path === given ? {} : { knownOnly: true }) }),
  };
}
