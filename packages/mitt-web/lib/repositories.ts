import { useEffect, useMemo, useState } from "react";
import { api, ApiError } from "./api";
import { plural } from "./describe";
import type { EventHub } from "./hub";
import type { MittEvent, Project, Workplace } from "./types";

// Repositories that GitHub keeps, or a host like it: finding one to work in,
// having it brought to Mitt's computer, and handing back the branch that a
// session made. Mitt asks the host as whoever is signed in to it there, and
// sends nothing there until the person says so.

/** A site that keeps repositories, and who is signed in to it on Mitt's computer. */
export interface RepositoryHost {
  readonly name: string;
  /** "GitHub". */
  readonly title: string;
  readonly account?: string;
  /** Why nobody is signed in, and what the person can run to change that. */
  readonly whyNot?: string;
  readonly command?: string;
}

/** What names a repository. */
export interface RepositoryName {
  readonly host: string;
  /** "acme/shop". */
  readonly id: string;
}

export interface Repository extends RepositoryName {
  readonly url: string;
  readonly description?: string;
  readonly isPrivate: boolean;
  /** Nothing can be sent to it. */
  readonly isReadOnly: boolean;
  readonly defaultBranch: string;
  readonly pushedAt?: string;
  /** Its folder, when it is on Mitt's computer already. */
  readonly root?: string;
}

export interface PullRequest {
  readonly number: number;
  readonly url: string;
  readonly title: string;
  readonly state: "draft" | "open" | "merged" | "closed";
}

/** How the branch of a session stands at the host of its project. */
export interface SessionRepository extends RepositoryName {
  readonly threadId: string;
  /** What people call the host: "GitHub". */
  readonly where: string;
  readonly branch: string;
  readonly commits: number;
  /** How many of them aren't there yet. */
  readonly unpushed: number;
  /** Some of the work isn't committed, and so isn't on the branch. */
  readonly uncommitted: boolean;
  /** When it was last sent there, and its page. */
  readonly pushed?: { readonly at: string; readonly url: string };
  /** The last pull request there was for it. */
  readonly pull?: PullRequest;
}

/** What a pull request could say, from what the commits say. */
export interface PullDraft {
  /** The branch it is to be taken into. */
  readonly base: string;
  readonly title: string;
  readonly body: string;
}

// ── In words ─────────────────────────────────────────────────────────────────

const isOpen = (pull: PullRequest | undefined): boolean => pull?.state === "open" || pull?.state === "draft";

/** What would take the work a step further: a pull request, or new commits for the one that is open. */
export function nextStep({ commits, unpushed, pull }: Pick<SessionRepository, "commits" | "unpushed" | "pull">): "propose" | "push" | undefined {
  if (commits === 0) return undefined;
  if (isOpen(pull)) return unpushed > 0 ? "push" : undefined;
  // One that was merged or closed is the end of it, unless there is something new.
  return pull && unpushed === 0 ? undefined : "propose";
}

/** "#12 open". */
export const pullWord = ({ number, state }: Pick<PullRequest, "number" | "state">): string => `#${number} ${state}`;

/** How much of the branch the host has. */
export function standingOf({ where, commits, unpushed, pushed }: SessionRepository): string {
  if (!pushed) return `It isn't on ${where} yet.`;
  if (unpushed === 0) return commits === 1 ? `Its commit is on ${where}.` : `Its commits are on ${where}.`;
  return `${plural(unpushed, "commit")} of it ${unpushed === 1 ? "isn't" : "aren't"} on ${where} yet.`;
}

/** Those whose name or description has every word. */
export function matching(repositories: ReadonlyArray<Repository>, text: string): Repository[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  return repositories.filter(({ id, description = "" }) => words.every((word) => `${id}\n${description}`.toLowerCase().includes(word)));
}

/**
 * Where a session works in a repository of a host: in a sandbox if there are
 * any to be had, else in a worktree. Either has a branch to hand back, which
 * the project's own folder hasn't.
 */
export const placeOfItsOwn = (): Promise<Workplace> =>
  api.sandboxSources().then(
    (sources) => (sources.some(({ whyNot }) => !whyNot) ? "sandbox" : "worktree"),
    () => "worktree",
  );

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

// ── Finding one ──────────────────────────────────────────────────────────────

export interface Finds {
  /** Undefined until something is known. */
  readonly repositories: ReadonlyArray<Repository> | undefined;
  /** The host is still asked: more may come. */
  readonly isLooking: boolean;
  readonly problem?: string;
}

/** How long someone has to stop writing before the host is asked. */
const PAUSE_MS = 180;

/** Looks for repositories while someone writes: first among those it has seen, then among all that the host has. */
export class RepositorySearch {
  private readonly seen = new Map<string, Repository>();
  /** Counts what was looked for, so an answer that comes late isn't taken for a later one's. */
  private asked = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly host: string,
    private readonly onFound: (finds: Finds) => void,
    private readonly pauseMs = PAUSE_MS,
  ) {}

  look(text: string): void {
    const asking = ++this.asked;
    clearTimeout(this.timer);
    this.onFound({ repositories: this.known(text), isLooking: true });
    this.timer = setTimeout(() => void this.ask(text, asking), text ? this.pauseMs : 0);
  }

  stop(): void {
    this.asked++;
    clearTimeout(this.timer);
  }

  private known(text: string): Repository[] | undefined {
    const known = matching([...this.seen.values()], text);
    return known.length ? known : undefined;
  }

  private async ask(text: string, asking: number): Promise<void> {
    try {
      const repositories = await api.repositories(this.host, text);
      for (const repository of repositories) this.seen.set(repository.id, repository);
      if (asking === this.asked) this.onFound({ repositories, isLooking: false });
    } catch (error) {
      if (asking === this.asked) this.onFound({ repositories: this.known(text), isLooking: false, problem: messageOf(error) });
    }
  }
}

/** The repositories of a host that fit a text, while someone looks for one. */
export function useRepositories(host: string | undefined, text: string): Finds {
  const [finds, setFinds] = useState<Finds>({ repositories: undefined, isLooking: true });
  const search = useMemo(() => (host ? new RepositorySearch(host, setFinds) : undefined), [host]);
  useEffect(() => search?.look(text), [search, text]);
  useEffect(() => () => search?.stop(), [search]);
  return finds;
}

// ── Having it brought here ───────────────────────────────────────────────────

/** A repository that was chosen and isn't here yet. */
export interface Arrival extends RepositoryName {
  /** "Downloading". */
  readonly step: string;
  /** How much of that is done, from 0 to 1. */
  readonly done: number;
  /** Why it doesn't come. */
  readonly problem?: string;
}

/** However its letters are written: hosts don't tell them apart. */
const isSame = (one: RepositoryName, other: RepositoryName): boolean => one.host === other.host && one.id.toLowerCase() === other.id.toLowerCase();

/** The daemon can't be reached, which says nothing of what it is at. */
const isUnreachable = (error: unknown): boolean => error instanceof ApiError && (error.status === 0 || error.status === 502);
/** How soon it is asked again then. */
const RETRY_MS = 1_500;

/**
 * Has the repository that was chosen last brought here. That goes on in the
 * daemon by itself, so when the line to it breaks off, it is asked again.
 */
export class Arrivals {
  private arrival: Arrival | undefined;
  private coming: Promise<Project> | undefined;
  /** What was given up last, until the daemon has heard of it: only then may it be asked for again. */
  private leaving: Promise<unknown> = Promise.resolve();
  /** Counts what was chosen, or given up. */
  private asked = 0;
  private readonly off: () => void;

  constructor(
    hub: Pick<EventHub, "subscribe">,
    private readonly onChange: (arrival: Arrival | undefined) => void,
    private readonly retryMs = RETRY_MS,
  ) {
    this.off = hub.subscribe((event) => this.hear(event));
  }

  /**
   * The project it is, once it is here: it becomes one at once, so what it
   * brings along is known before the first message. Rejects when it can't be
   * had, and with an `AbortError` when it is given up.
   */
  bring(name: RepositoryName): Promise<Project> {
    if (this.coming && this.arrival && !this.arrival.problem && isSame(name, this.arrival)) return this.coming;
    this.giveUp();
    return (this.coming = this.fetch(name));
  }

  /** Stops it where it is, or takes back what is said of why it didn't come. */
  giveUp(): void {
    const { arrival } = this;
    if (!arrival) return;
    this.asked++;
    this.tell(undefined);
    if (!arrival.problem) this.leaving = api.giveUpRepository(arrival.host, arrival.id).catch(() => undefined);
  }

  /** Nobody listens any more. What is on its way still comes. */
  stop(): void {
    this.off();
  }

  private async fetch({ host, id }: RepositoryName): Promise<Project> {
    const asking = ++this.asked;
    const stillWanted = () => {
      if (asking !== this.asked) throw new DOMException(`${id} was given up.`, "AbortError");
    };
    this.tell({ host, id, step: "Downloading", done: 0 });
    for (;;) {
      try {
        await this.leaving;
        stillWanted();
        const { root } = await api.openRepository(host, id);
        const project = await api.reopen(root);
        stillWanted();
        this.tell(undefined);
        return project;
      } catch (error) {
        stillWanted();
        if (!isUnreachable(error)) {
          this.tell({ host, id, step: "Downloading", done: 0, problem: messageOf(error) });
          throw error;
        }
        await pause(this.retryMs);
      }
    }
  }

  private hear({ type, data }: MittEvent): void {
    const { arrival } = this;
    if (type !== "repositories.copying" || !arrival || arrival.problem) return;
    const { host, id, step, done } = data as unknown as Arrival;
    if (isSame({ host, id }, arrival)) this.tell({ host, id, step, done });
  }

  private tell(arrival: Arrival | undefined): void {
    this.arrival = arrival;
    this.onChange(arrival);
  }
}

// ── What a session hands back ────────────────────────────────────────────────

type News = Pick<EventHub, "subscribe" | "onReset">;

/** Something may have become of a session's branch: more commits, more of them sent, or a pull request. */
function isNews({ type, data }: MittEvent): boolean {
  // A sandbox's code comes home after a turn, and as it goes to sleep.
  if (type === "machines.changed") return data.state === "asleep" || data.state === "none";
  return type === "daemon.turn.ended" || type === "repositories.changed";
}

/** Follows how a session's branch stands at its host. */
export class SessionRepositoryWatch {
  private readings = 0;
  private readonly offs: ReadonlyArray<() => void>;

  constructor(
    private readonly sessionId: string,
    hub: News,
    private readonly onChange: (repository: SessionRepository | null) => void,
  ) {
    this.offs = [hub.subscribe((event) => void (event.data.threadId === sessionId && isNews(event) && this.read())), hub.onReset(() => void this.read())];
    void this.read();
  }

  /** It stays as it was when it can't be read. */
  async read(): Promise<void> {
    const reading = ++this.readings;
    const repository = await api.sessionRepository(this.sessionId).catch(() => undefined);
    if (repository !== undefined && reading === this.readings) this.onChange(repository);
  }

  stop(): void {
    for (const off of this.offs) off();
    this.readings++;
  }
}

/**
 * How the branch of the session with this id stands at its host; undefined
 * for one that has none to send there. Read again when the person comes back
 * to the window, since they may have merged it meanwhile.
 */
export function useSessionRepository(sessionId: string | undefined, hub: EventHub): SessionRepository | undefined {
  const [repository, setRepository] = useState<SessionRepository | null>(null);
  useEffect(() => {
    if (!sessionId) return;
    const watch = new SessionRepositoryWatch(sessionId, hub, setRepository);
    const look = () => void watch.read();
    window.addEventListener("focus", look);
    return () => {
      watch.stop();
      window.removeEventListener("focus", look);
    };
  }, [sessionId, hub]);
  return repository && repository.threadId === sessionId ? repository : undefined;
}
