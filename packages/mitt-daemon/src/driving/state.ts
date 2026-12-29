import type { TrustItem } from "../plugin.js";
import type { CommandInfo } from "../plugins/commands/index.js";
import type { ThreadMachine } from "../plugins/machines/index.js";
import type { ResultList } from "../plugins/outputs/index.js";

/**
 * How a thread stands, for whoever started it and isn't there to watch:
 *
 * - `new`: nobody has sent it a message;
 * - `working`;
 * - `waiting`: for an answer to one of its `approvals`;
 * - `done`: the agent stopped by itself, and `reply` is what it said last;
 * - `failed`: `error` says why;
 * - `stopped`: someone stopped it, or what it waited for was never answered.
 */
export type Standing = "new" | "working" | "waiting" | "done" | "failed" | "stopped";

/** The longest a client may wait for one answer, in seconds: whatever is between them may cut off one that takes longer. */
export const LONGEST_WAIT_S = 60;

/** A thread in one answer: how it stands, what it said, what it needs and what it made. */
export interface ThreadState extends Partial<ResultList> {
  readonly instanceId: string;
  readonly threadId: string;
  readonly title?: string;
  /** Where it works: the project, or the workspace it has of its own. */
  readonly root: string;
  readonly state: Standing;
  /** The turn under way, or the last one. */
  readonly run?: { readonly id: string; readonly startedAt: string; readonly finishedAt?: string };
  /** The agent's last words, once it stopped: what it did, or what it asks. */
  readonly reply?: string;
  readonly error?: string;
  /** What else there is to know of the turn, once it stopped, in the app's words: that a message was refused, or the reply cut off. */
  readonly notices?: ReadonlyArray<string>;
  /** While it works: the tool it is using. Long texts in its input are cut. */
  readonly doing?: { readonly tool: string; readonly input: unknown; readonly since: string };
  /** What waits for an answer, oldest first. */
  readonly approvals: ReadonlyArray<WaitingApproval>;
  /** The machine it has to itself, if it has one, and what it has made of the code there. */
  readonly machine?: ThreadMachine;
  /** What it has running in the background, also between its turns. */
  readonly commands?: ReadonlyArray<CommandInfo>;
  /** What the project wants to run, or allow itself, that isn't allowed yet: it works without those. */
  readonly untrusted?: ReadonlyArray<WaitingTrust>;
}

/** Something that isn't allowed in the project yet. Its `key` is what an answer names. */
export interface WaitingTrust extends Pick<TrustItem, "key" | "kind" | "title" | "detail" | "source"> {
  /** Only the person may allow it. */
  readonly reserved?: true;
  /** The thread had a use for it, and went on without. */
  readonly wanted?: true;
}

export interface WaitingApproval extends ApprovalNote {
  readonly id: string;
  /** The turn that makes the call, and the call's own id, as on their events. */
  readonly runId: string;
  readonly callUid?: string;
  readonly tool: string;
  readonly input: unknown;
  readonly since: string;
}

/** What the app has to say of a call that waits. */
export interface ApprovalNote {
  /** Why it asks, as part of a sentence: "it reads a file that may hold credentials". */
  readonly reason?: string;
  /** Only the person may allow it. Whoever drives the thread may still deny it. */
  readonly reserved?: true;
}
