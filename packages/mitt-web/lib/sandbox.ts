import { useEffect, useState } from "react";
import { api } from "./api";
import type { ChangedFile } from "./changes";
import { plural } from "./describe";
import type { EventHub } from "./hub";
import type { MittEvent } from "./types";

// A sandbox is a machine of its own that a session works in: a container, for
// now. What the session does to the code comes home to the daemon, and
// everything here is read from there. So looking never wakes a sandbox that
// sleeps, and its folder is never looked for on the daemon's own computer.

/** `none`: the session has no machine yet, or none any more. `waiting`: as many as may be are awake, and all of them work. */
export type SandboxState = "none" | "waiting" | "starting" | "awake" | "asleep";

/** A session's sandbox. */
export interface Sandbox {
  /** The session's id. */
  readonly threadId: string;
  /** The folder of its project. */
  readonly projectRoot: string;
  /** Where it comes from: "Docker". */
  readonly where: string;
  readonly state: SandboxState;
  /** What is going on while it starts. */
  readonly step?: string;
  /** Why what was done in it couldn't be brought home. It is kept until that works. */
  readonly unsaved?: string;
  readonly usedAt: string;
}

/** What a session has made of the code in its sandbox so far. */
export interface SandboxWork {
  readonly branch: string;
  /** What `git merge` takes to get every commit: the branch, or the last commit while the branch isn't there yet. */
  readonly revision: string;
  readonly commits: number;
  /** What it changes in all, committed or not. */
  readonly files: number;
  readonly added: number;
  readonly removed: number;
  /** Some of it isn't committed, and so isn't on the branch. */
  readonly uncommitted: boolean;
  /** Why the project's own copy of the branch hasn't got every commit, when it hasn't. */
  readonly behind?: string;
}

/** A place sandboxes come from. */
export interface SandboxSource {
  readonly name: string;
  readonly title: string;
  /** Why it has none to give now: "Docker isn't running." */
  readonly whyNot?: string;
}

/** All that is shown of the sandbox of the session on screen. */
export interface SessionSandbox {
  readonly sandbox: Sandbox;
  readonly work: SandboxWork;
  readonly changed: ReadonlyArray<ChangedFile>;
}

// ── In words ─────────────────────────────────────────────────────────────────

export const STATE_WORD: Readonly<Record<SandboxState, string>> = {
  none: "Made when it is needed",
  waiting: "Waiting for a free one",
  starting: "Starting",
  awake: "Awake",
  asleep: "Asleep",
};

/** What a session waits for before it can work in its sandbox; undefined once that is ready. */
export function waitOf({ state, step }: Pick<Sandbox, "state" | "step">): string | undefined {
  if (state === "waiting") return "Waiting for a free sandbox";
  return state === "starting" ? step ?? "Starting the sandbox" : undefined;
}

/** Whether the session has done anything to the code yet. */
export const hasWork = ({ commits, files }: Pick<SandboxWork, "commits" | "files">): boolean => commits > 0 || files > 0;

/** "2 commits, 3 files", or "3 files" while nothing is committed. */
export const sizeOf = ({ commits, files }: Pick<SandboxWork, "commits" | "files">): string => [...(commits ? [plural(commits, "commit")] : []), plural(files, "file")].join(", ");

// ── Kept as it is ────────────────────────────────────────────────────────────

type News = Pick<EventHub, "subscribe" | "onReset">;

/** The sandbox an event of the daemon is about. */
const newsOf = ({ type, data }: MittEvent): Sandbox | undefined => (type === "machines.changed" ? (data as unknown as Sandbox) : undefined);

/**
 * Follows a session's sandbox. It is read at the start and each time code
 * may have come home: after a turn, and as the sandbox goes to sleep.
 */
export class SandboxWatch {
  private known: SessionSandbox | undefined;
  /** What the sandbox was said to be last, and how often anything was said: an answer is only as new as its question. */
  private heard: Sandbox | undefined;
  private news = 0;
  private readings = 0;
  private readonly offs: ReadonlyArray<() => void>;

  constructor(
    private readonly sessionId: string,
    hub: News,
    private readonly onChange: (known: SessionSandbox) => void,
  ) {
    this.offs = [hub.subscribe((event) => this.hear(event)), hub.onReset(() => void this.read())];
    void this.read();
  }

  stop(): void {
    for (const off of this.offs) off();
    this.readings++;
  }

  private hear(event: MittEvent): void {
    if (event.data.threadId !== this.sessionId) return;
    const sandbox = newsOf(event);
    if (sandbox) {
      this.news++;
      this.heard = sandbox;
      if (this.known) this.tell({ ...this.known, sandbox });
    }
    if (sandbox ? sandbox.state === "asleep" || sandbox.state === "none" : event.type === "daemon.turn.ended") void this.read();
  }

  private async read(): Promise<void> {
    const reading = ++this.readings;
    const news = this.news;
    try {
      const [state, files] = await Promise.all([api.sandbox(this.sessionId), api.sandboxChanges(this.sessionId)]);
      if (reading !== this.readings) return;
      this.tell({
        sandbox: news === this.news ? state : this.heard ?? state,
        work: state,
        changed: files.map((file) => ({ file, key: `${this.sessionId}\n${reading}\n${file.path}`, read: () => api.sandboxDiff(this.sessionId, file.path) })),
      });
    } catch {
      // It stays as it was, until there is news again.
    }
  }

  private tell(known: SessionSandbox): void {
    this.known = known;
    this.onChange(known);
  }
}

/** The sandbox of the session with this id, which works in one; undefined until it is read. */
export function useSandbox(sessionId: string | undefined, hub: EventHub): SessionSandbox | undefined {
  const [known, setKnown] = useState<SessionSandbox>();
  useEffect(() => {
    if (!sessionId) return;
    const watch = new SandboxWatch(sessionId, hub, setKnown);
    return () => watch.stop();
  }, [sessionId, hub]);
  return known?.sandbox.threadId === sessionId ? known : undefined;
}

/** Every session's sandbox that there is, last used first; undefined until read. */
export function useSandboxes(hub: EventHub): ReadonlyArray<Sandbox> | undefined {
  const [list, setList] = useState<ReadonlyArray<Sandbox>>();
  useEffect(() => {
    let live = true;
    const read = () => void api.sandboxes().then((found) => live && setList(found), () => undefined);
    read();
    const offEvents = hub.subscribe((event) => {
      const changed = newsOf(event);
      if (changed) setList((current) => current && withChange(current, changed));
    });
    const offReset = hub.onReset(read);
    return () => {
      live = false;
      offEvents();
      offReset();
    };
  }, [hub]);
  return list?.filter(({ state }) => state !== "none");
}

function withChange(list: ReadonlyArray<Sandbox>, changed: Sandbox): ReadonlyArray<Sandbox> {
  const isThere = list.some(({ threadId }) => threadId === changed.threadId);
  return isThere ? list.map((sandbox) => (sandbox.threadId === changed.threadId ? changed : sandbox)) : [changed, ...list];
}

/** Where sandboxes come from, for as long as someone looks: read again when they come back to the window, since they may have started Docker meanwhile. */
export function useSandboxSources(looking: boolean): ReadonlyArray<SandboxSource> | undefined {
  const [sources, setSources] = useState<ReadonlyArray<SandboxSource>>();
  useEffect(() => {
    if (!looking) return;
    let live = true;
    const read = () => void api.sandboxSources().then((found) => live && setSources(found), () => undefined);
    read();
    window.addEventListener("focus", read);
    return () => {
      live = false;
      window.removeEventListener("focus", read);
    };
  }, [looking]);
  return sources;
}
