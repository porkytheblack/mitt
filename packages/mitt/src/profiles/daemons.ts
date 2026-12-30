import { InvalidRequestError } from "mitt-daemon";
import type { DaemonClient, StoppedDaemon } from "mitt-daemon/client";
import { connectDaemon, runningDaemon, stopRunningDaemon } from "../client/local.js";
import { FIRST_PROFILE } from "../state/profile.js";
import { deleteProfile, listProfiles, profileCalled, type KnownProfile } from "./store.js";

/** The other profiles' daemons. Each runs for as long as Mitt does: an agent may have something to do at any hour, whichever profile the person looks at. */

/** The daemon of a profile, started when it isn't running. */
export async function openProfile(id: string): Promise<DaemonClient> {
  return connectDaemon((await profileCalled(id)).id);
}

/** Starts those of all the others, one after another, so they don't all take the computer at once. */
export async function openOthers(log: (line: string) => void): Promise<void> {
  for (const { id, first } of await listProfiles()) {
    if (first) continue;
    await openProfile(id).catch((error: unknown) => log(`profile ${id}: ${error instanceof Error ? error.message : String(error)}`));
  }
}

/** How many threads the daemon lists at once. */
const MOST_AT_ONCE = 500;

export interface StoppedProfile {
  readonly profile: KnownProfile;
  readonly daemon: StoppedDaemon;
}

/** Stops the daemons of these profiles that run, the first one first: it would start the others again. */
export async function stopProfiles(profiles: ReadonlyArray<KnownProfile>): Promise<StoppedProfile[]> {
  const stopped: StoppedProfile[] = [];
  for (const profile of profiles) {
    const daemon = await stopRunningDaemon(profile.id);
    if (daemon) stopped.push({ profile, daemon });
  }
  return stopped;
}

/**
 * Removes a profile for good: its config and keys, its agent and what that
 * remembers, its sessions, and the worktrees and containers they worked in.
 * The person's folders stay, also those Mitt made for work that had none:
 * what is in them may be all there is of it.
 */
export async function removeProfile(id: string): Promise<void> {
  if (id === FIRST_PROFILE) throw new InvalidRequestError("The profile Mitt began with stays.");
  const profile = await profileCalled(id);
  const daemon = await openProfile(id);
  const working = (await daemon.recentThreads(MOST_AT_ONCE)).filter(({ running }) => running);
  if (working.length) throw new InvalidRequestError(`${working.length === 1 ? "A session is" : `${working.length} sessions are`} at work in ${profile.name}. Stop ${working.length === 1 ? "it" : "them"} first.`);
  for (let threads = await daemon.recentThreads(MOST_AT_ONCE); threads.length; threads = await daemon.recentThreads(MOST_AT_ONCE)) {
    for (const thread of threads) await daemon.removeThread(thread.id);
  }
  const stopped = await stopRunningDaemon(id);
  if (stopped && !stopped.gone) throw new Error(`${profile.name} is still stopping (pid ${stopped.pid}). Try again in a moment.`);
  await deleteProfile(id);
}

/** How a profile gets on, for whoever looks at another. */
export interface ProfileState {
  /** Its daemon runs. */
  readonly running: boolean;
  /** Sessions at work, those that wait for the person among them. */
  readonly working: number;
  /** Sessions that wait for the person. */
  readonly waiting: number;
}

const AT_REST: ProfileState = { running: false, working: 0, waiting: 0 };

/** Without starting its daemon. One that doesn't answer in time is as good as away. */
export async function stateOfProfile(id: string): Promise<ProfileState> {
  try {
    const daemon = await runningDaemon(id);
    if (!daemon) return AT_REST;
    const working = (await daemon.recentThreads()).filter(({ running }) => running);
    const states = await Promise.all(working.map((thread) => daemon.state(thread.id)));
    return { running: true, working: working.length, waiting: states.filter(({ state }) => state === "waiting").length };
  } catch {
    return AT_REST;
  }
}
