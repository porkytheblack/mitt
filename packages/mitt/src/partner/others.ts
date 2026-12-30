import type { DaemonClient, ThreadSummary } from "mitt-daemon/client";
import { connectDaemon, runningDaemon } from "../client/local.js";
import { listProfiles, type KnownProfile } from "../profiles/store.js";
import { profileNow } from "../state/profile.js";
import { FROM_AGENT_TAG, PARTNER, isArchived } from "../protocol.js";
import { preferencesOf } from "./preferences.js";

/*
 * The agents of the person's other profiles, as this one's knows them. Each
 * works in its own Mitt, with its own projects, keys and memory. They can
 * write to each other, look at what the other has sessions at, and hand files
 * over. The person can keep a profile's agent out of it, which hides it from
 * the others too.
 */

/** One of them. */
export interface OtherAgent {
  readonly profile: Pick<KnownProfile, "id" | "name">;
  /** What the person calls it there. Unknown while its Mitt isn't running. */
  readonly name?: string;
  /** It is at something for the person right now. */
  readonly busy: boolean;
  /** Its latest sessions. */
  readonly sessions: ReadonlyArray<ThreadSummary>;
  /** The conversation it is in, where it hears what belongs to none. */
  readonly conversation?: string;
}

const LATEST = 20;
const MOST_MS = 3_000;

/** Those that take part, whether they run or not. One that can't be asked now is listed by its profile alone. */
export async function otherAgents(here = profileNow()): Promise<OtherAgent[]> {
  const profiles = (await listProfiles()).filter(({ id }) => id !== here);
  const found = await Promise.all(profiles.map(({ id, name }) => soon(lookAt({ id, name })).catch((): OtherAgent => ({ profile: { id, name }, busy: false, sessions: [] }))));
  return found.filter((other) => other !== undefined);
}

async function lookAt(profile: OtherAgent["profile"]): Promise<OtherAgent | undefined> {
  const daemon = await runningDaemon(profile.id);
  if (!daemon) return { profile, busy: false, sessions: [] };
  const [states, sessions] = await Promise.all([daemon.standing(), daemon.recentThreads(LATEST)]);
  const state = states.find(({ id }) => id === PARTNER);
  if (!state) return undefined;
  const { name, others } = preferencesOf(state);
  return others ? { profile, name, busy: state.running, sessions: sessions.filter((session) => !isArchived(session)), conversation: state.threadId } : undefined;
}

/** A daemon that hangs keeps no turn waiting. */
const soon = <T>(work: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error("It didn't answer in time.")), MOST_MS);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
};

/** The one an agent means: by its profile's name or id, or by its own name where only one is called that. */
export function otherCalled(word: string, others: ReadonlyArray<OtherAgent>): OtherAgent {
  const wanted = word.trim().toLowerCase();
  const by = (test: (other: OtherAgent) => boolean) => others.filter(test);
  const [found] = [...by(({ profile }) => profile.id === wanted || profile.name.toLowerCase() === wanted), ...(by(({ name }) => name?.toLowerCase() === wanted).length === 1 ? by(({ name }) => name?.toLowerCase() === wanted) : [])];
  if (found) return found;
  throw new Error(`There is no agent for ${JSON.stringify(word)}. Name one by its profile: ${others.map(({ profile }) => JSON.stringify(profile.name)).join(", ") || "there is none now"}.`);
}

/** Its daemon, started when it isn't running. */
export const daemonOf = ({ profile }: Pick<OtherAgent, "profile">): Promise<DaemonClient> => connectDaemon(profile.id);

/** How often in a row two agents may write to each other before the person has a say. */
export const MOST_BACK_AND_FORTH = 12;

/** What one agent is told by another, on its way there. */
export interface Heard {
  /** The profile it comes from, by its id. */
  readonly from: string;
  readonly message: string;
  /** The conversation of the one that writes, where an answer belongs. */
  readonly answerTo: string;
  /** The conversation it belongs to there; without one, that which the other is in. */
  readonly conversation?: string;
  /** How many messages went between them for this, this one included, since the person or something else began it. */
  readonly count: number;
}

/** The same, as the daemon hands it to the agent. */
export interface HeardFrom {
  readonly profile: string;
  readonly in: string;
  readonly name: string;
  readonly answerTo: string;
  readonly count: number;
}

const escaped = (value: string): string => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/** How a message reads to the agent it is for. The words are the other's, and can't end the tag they are in. */
export const heardAs = ({ profile, in: where, name, answerTo, count }: HeardFrom, message: string): string => {
  const words = message.replaceAll(`</${FROM_AGENT_TAG}`, `<\\/${FROM_AGENT_TAG}`);
  return `<${FROM_AGENT_TAG} profile="${escaped(profile)}" in="${escaped(where)}" name="${escaped(name)}" conversation="${escaped(answerTo)}">\n${words}\n</${FROM_AGENT_TAG}>\n${count >= MOST_BACK_AND_FORTH ? "You two have written back and forth long enough: don't answer this. If something is still open, tell your user." : `When it asks something of you, answer with message_agent, with conversation ${JSON.stringify(answerTo)}. When it only tells you something, there is nothing to answer.`}`;
};
