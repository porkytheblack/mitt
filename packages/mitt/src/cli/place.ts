import { homedir } from "node:os";
import { remoteComputer, thisComputer, type Link, type Remote } from "../client/link.js";
import { Project } from "../client/project.js";
import { rootHere } from "../client/roots.js";
import { inside } from "../project/paths.js";
import { isExposed } from "../project/remotes.js";
import type { Mode, Workplace } from "../protocol.js";
import { yellow } from "./terminal.js";

/** Where a command works, as its options say. */
export interface Place {
  /** A computer the person's config names under "remotes"; without one, this computer. */
  readonly remote?: string;
  /** A folder there; without one, the folder the command is run in. */
  readonly project?: string;
  /** Makes that folder when it isn't there. */
  readonly create?: boolean;
}

/** Which session a command works in, and how. */
export interface SessionOptions extends Place {
  readonly mode: Mode;
  /** One to go on with: by its id or the end of it, or the project's latest. Without either, a new one. */
  readonly session?: string;
  readonly latest?: boolean;
  /** Where a new session works. Default: in the project's own folder. */
  readonly workspace?: Workplace;
  /** The kit for this session, by its id. Default: the project's, or what a session has already. */
  readonly kit?: string;
}

/** The daemon a command is for. */
export async function linkTo(remote: string | undefined): Promise<Link> {
  return remote === undefined ? thisComputer : (await remoteTo(remote)).link;
}

/** Another computer a command is for. The person is told when others can read what goes there. */
export async function remoteTo(name: string): Promise<Remote> {
  const remote = await remoteComputer(name);
  if (isExposed(remote.url)) {
    process.stderr.write(`${yellow(`${name} is at a plain http address (${remote.url}): anyone on the way can read its token and what you send. Put TLS in front of it.`)}\n`);
  }
  return remote;
}

/** The project a command is for. */
export async function projectAt({ remote, project, create }: Place): Promise<Project> {
  if (remote !== undefined && project === undefined) throw new Error("Say which folder on that computer: --project ~/work/lamp.");
  const link = await linkTo(remote);
  const daemon = await link.connect();
  if (project === undefined) return Project.open(daemon, process.cwd());
  return Project.at(daemon, link.here ? await rootHere(daemon, project) : folderThere(project), { create });
}

/**
 * A folder as another computer knows it. A shell turns `~/work` into the home
 * folder of this one before Mitt sees it, and the one there was meant.
 */
export const folderThere = (path: string, home = homedir()): string => (inside(path, home) ? `~${path.slice(home.length)}` : path);
