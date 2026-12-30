import { homedir } from "node:os";
import { join } from "node:path";

/*
 * Which of the person's profiles this process is for, and where each one
 * keeps its things. A profile is a Mitt of its own: a config with its models
 * and keys, a daemon with its projects and sessions, and an agent with its
 * memory. The projects, keys and memory of one aren't another's; their agents
 * know of each other and talk (partner/others.ts). The first is Mitt as it
 * always was, where it always was; the others are in folders beside its things.
 */

/** The profile there is from the start. */
export const FIRST_PROFILE = "default";

/** An id names two folders and a part of an address, so it is a plain word. */
const ID = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/;
export const isProfileId = (id: string): boolean => ID.test(id);

/** Tells a daemon, and every run it starts, which profile they are for. */
const VARIABLE = "MITT_PROFILE";

export function profileNow(): string {
  const id = process.env[VARIABLE] || FIRST_PROFILE;
  if (!isProfileId(id)) throw new Error(`${VARIABLE} is no profile's id: ${JSON.stringify(id)}. mitt profiles lists them.`);
  return id;
}

/** From here on this process, and what it starts, is for this profile. */
export function useProfile(id: string): void {
  process.env[VARIABLE] = id;
  profileNow();
}

/** Where every profile's config is, the first one's straight in it. */
export const configRoot = (): string => join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "mitt");

/** Where every profile's data is: `$MITT_HOME`, else `$XDG_DATA_HOME/mitt`, else `~/.local/share/mitt`. */
export const dataRoot = (): string => process.env.MITT_HOME || join(process.env.XDG_DATA_HOME || join(homedir(), ".local", "share"), "mitt");

/** The folder in a root with those that aren't the first. */
export const profilesIn = (root: string): string => join(root, "profiles");

const of = (root: string, id: string): string => (id === FIRST_PROFILE ? root : join(profilesIn(root), id));

export const configDir = (id = profileNow()): string => of(configRoot(), id);
export const dataDir = (id = profileNow()): string => of(dataRoot(), id);
