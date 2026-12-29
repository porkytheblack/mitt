/** Who or what stopped a command that hadn't ended by itself: whoever watches the thread, its agent, the daemon as it stopped, or the time nobody had a use for it. */
export type StoppedBy = "person" | "agent" | "daemon" | "idle";

/** How a command ended. */
export interface CommandEnd {
  readonly at: string;
  /** Null when a signal ended it, or nobody knows. */
  readonly code: number | null;
  readonly signal?: NodeJS.Signals;
  readonly by?: StoppedBy;
  /** Something it had started still ran when it ended (`server &`), and was then stopped. */
  readonly leftRunning?: true;
  /** What went wrong with the computer it ran on. */
  readonly problem?: string;
}

/** A command that a thread left running. */
export interface CommandInfo {
  readonly threadId: string;
  /** `bg1`, `bg2`: the thread's own numbers. */
  readonly id: string;
  readonly command: string;
  /** What it is for, as whoever started it put it. */
  readonly description?: string;
  readonly startedAt: string;
  /** The ports it listens on now. Only known on the daemon's own computer. */
  readonly ports: ReadonlyArray<number>;
  /** Runs on a computer of the thread's own, whose ports nobody else reaches. */
  readonly elsewhere?: true;
  /** Undefined while it runs. */
  readonly ended?: CommandEnd;
  /** It has printed something the agent hasn't read, or it has ended and the agent doesn't know. */
  readonly unread: boolean;
}

/** What the daemon keeps of one. */
export interface CommandRecord {
  readonly about: Pick<CommandInfo, "id" | "command" | "description" | "startedAt" | "elsewhere">;
  readonly ended?: CommandEnd;
  /** Its process group on this computer, by which a later daemon finds it when this one is killed. */
  readonly group?: number;
  /** How far into its output the agent has read. */
  readonly read: number;
  /** The agent knows how it ended. */
  readonly told?: true;
}

/** The commands of one thread, oldest first. */
export interface ThreadRecord {
  readonly threadId: string;
  readonly commands: ReadonlyArray<CommandRecord>;
}
