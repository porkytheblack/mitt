import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "./api";
import type { EventHub } from "./hub";
import type { MittEvent } from "./types";

// What sessions leave running beside their work: a dev server, a watcher, a
// long build. The daemon runs these, so they go on between turns, until they
// end or someone stops them.

export interface CommandEnd {
  readonly at: string;
  /** Null when a signal ended it, or nobody knows. */
  readonly code: number | null;
  readonly signal?: string;
  readonly by?: "person" | "agent" | "daemon" | "idle";
  readonly problem?: string;
}

export interface SessionCommand {
  /** The session's id. */
  readonly threadId: string;
  /** The session's own number for it: `bg1`. */
  readonly id: string;
  readonly command: string;
  readonly description?: string;
  readonly startedAt: string;
  /** The ports it listens on. */
  readonly ports: ReadonlyArray<number>;
  /** Undefined while it runs. */
  readonly ended?: CommandEnd;
}

// ── In words ─────────────────────────────────────────────────────────────────

/** What to call it: what it is for, or what it runs. */
export const nameOf = ({ description, command }: Pick<SessionCommand, "description" | "command">): string => description?.trim() || command.trim().split("\n", 1)[0]!;

/** Where it is to be opened. Those of another computer's sessions can't be from here. */
export const addressesOf = ({ ports, ended }: Pick<SessionCommand, "ports" | "ended">, computer: string | undefined): string[] =>
  ended || computer ? [] : ports.map((port) => `http://localhost:${port}`);

/** An address without what goes without saying: `localhost:5173`. */
export const shortAddress = (address: string): string => address.replace(/^http:\/\//, "");

const STOPPED: Readonly<Record<NonNullable<CommandEnd["by"]>, string>> = {
  person: "You stopped it",
  agent: "Mitt stopped it",
  daemon: "Stopped when Mitt was",
  idle: "Stopped after a while without work",
};

export function endOf({ code, signal, by, problem }: CommandEnd): string {
  if (by) return STOPPED[by];
  if (problem) return problem;
  if (signal) return `Killed by ${signal}`;
  return code === 0 ? "Finished" : `Exit code ${code}`;
}

/** Whether it ended as nobody meant it to. */
export const isFailed = ({ code, by }: CommandEnd): boolean => !by && code !== 0;

export const isRunning = ({ ended }: SessionCommand): boolean => ended === undefined;

// ── Kept as they are ─────────────────────────────────────────────────────────

type News = Pick<EventHub, "subscribe" | "onReset">;

const newsOf = ({ type, data }: MittEvent): SessionCommand | undefined => (type === "commands.changed" ? (data as unknown as SessionCommand) : undefined);

const isSame = (one: SessionCommand, other: SessionCommand): boolean => one.threadId === other.threadId && one.id === other.id;

/** Follows the commands of every session. */
export class CommandsWatch {
  private known: ReadonlyArray<SessionCommand> = [];
  /** What was told while a reading was under way: an answer is only as new as its question. */
  private heard: SessionCommand[] = [];
  private readings = 0;
  private readonly offs: ReadonlyArray<() => void>;

  constructor(
    hub: News,
    private readonly onChange: (known: ReadonlyArray<SessionCommand>) => void,
  ) {
    this.offs = [hub.subscribe((event) => this.hear(newsOf(event))), hub.onReset(() => void this.read())];
    void this.read();
  }

  stop(): void {
    for (const off of this.offs) off();
    this.readings++;
  }

  private hear(command: SessionCommand | undefined): void {
    if (!command) return;
    this.heard.push(command);
    this.tell(withChange(this.known, command));
  }

  private async read(): Promise<void> {
    const reading = ++this.readings;
    this.heard = [];
    // An older daemon runs none.
    const commands = await api.commands().catch(() => undefined);
    if (reading === this.readings && commands) this.tell(this.heard.reduce(withChange, commands));
  }

  private tell(known: ReadonlyArray<SessionCommand>): void {
    this.known = known;
    this.onChange(known);
  }
}

const withChange = (list: ReadonlyArray<SessionCommand>, changed: SessionCommand): ReadonlyArray<SessionCommand> =>
  list.some((one) => isSame(one, changed)) ? list.map((one) => (isSame(one, changed) ? changed : one)) : [...list, changed];

const NONE: ReadonlyArray<SessionCommand> = [];

/** Every session's, by its id, oldest first. */
export function useCommands(hub: EventHub): ReadonlyMap<string, ReadonlyArray<SessionCommand>> {
  const [known, setKnown] = useState(NONE);
  useEffect(() => {
    const watch = new CommandsWatch(hub, setKnown);
    return () => watch.stop();
  }, [hub]);
  return useMemo(() => Map.groupBy(known, ({ threadId }) => threadId), [known]);
}

/** Those of one session, ended ones too. */
export const leftBy = (commands: ReadonlyMap<string, ReadonlyArray<SessionCommand>>, sessionId: string | null): ReadonlyArray<SessionCommand> => (sessionId ? commands.get(sessionId) : undefined) ?? NONE;

const READ_EVERY_MS = 1_500;

/** The end of what a command printed, read again while it runs; undefined until it is read. */
export function useCommandOutput({ threadId, id, ended }: SessionCommand): string | undefined {
  const [output, setOutput] = useState<string>();
  const isOver = ended !== undefined;
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      const text = await api.commandOutput(threadId, id).catch(() => undefined);
      if (!live) return;
      if (text !== undefined) setOutput(text);
      if (!isOver) timer = setTimeout(() => void read(), READ_EVERY_MS);
    };
    void read();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [threadId, id, isOver]);
  return output;
}

export interface Stopping {
  /** Whether this one is being stopped. */
  readonly has: (key: string) => boolean;
  /** Why the last one wasn't. */
  readonly problem: string | undefined;
  /** Stops something by the key it is listed under. It leaves the list once it has ended. */
  readonly stop: (key: string, how: () => Promise<unknown>) => void;
}

export function useStopping(): Stopping {
  const [keys, setKeys] = useState<ReadonlySet<string>>(new Set());
  const [problem, setProblem] = useState<string>();
  const stop = useCallback((key: string, how: () => Promise<unknown>) => {
    setProblem(undefined);
    setKeys((now) => new Set(now).add(key));
    how().catch((error: Error) => {
      setProblem(error.message);
      setKeys((now) => new Set([...now].filter((one) => one !== key)));
    });
  }, []);
  return useMemo(() => ({ has: (key) => keys.has(key), problem, stop }), [keys, problem, stop]);
}
