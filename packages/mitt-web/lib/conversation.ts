import { Allowances } from "./allowances";
import { api, ApiError, titleFrom } from "./api";
import { attachmentsWeight, messageParts, shownAttachment, withBeside, type Attachment } from "./attachments";
import { describeFailure, isPlanUsedUp } from "./describe";
import type { EventHub } from "./hub";
import type { RunMark } from "./placement";
import { Reports } from "./reports";
import { fromOf, type Carried, type Expectation } from "./results";
import { applyEvents, fromTranscript, isUnread, waitingLast, withApprovals, type Item, type NoteItem, type NoticeItem, type ToolItem, type UserItem } from "./timeline";
import { TAKEN_BACK, begun, cameLate, isOurs, joinedFrom, leftOver, messageAsSent, refusedIn, settled, settledBy, unreadEvent, withMessageOf, withUnread, withoutTaken } from "./waiting";
import { cutOff, waitAfter, type ModelWait } from "./waits";
import { ACTIVE, MODE_SETTING, TERMINAL_EVENTS, type Approval, type ContentPart, type MittEvent, type ListedSession, type Mode, type Run, type Settings, type Transcript, type Usage, type Workplace } from "./types";

/** Events handled the moment they arrive, not at the next frame: an approval the person allowed is answered at once. */
const NOW_EVENTS = new Set(["agent.foundry.approval.requested"]);
/** A hidden tab gets no animation frames, so its events are applied on a timer instead. */
const HIDDEN_FLUSH_MS = 250;
/** Mitt's daemon takes requests of up to 32 MiB, a mid-work message with its files included; leave room for the envelope. */
const INJECT_BYTES = 30_000_000;
/** How many of a session's latest runs to read reports from when it loads. */
const REPORTED_RUNS = 40;
/** Events that come once a run has its message in the conversation. */
const READ_EVENTS = new Set(["agent.turn_start", "agent.model_request"]);

export interface ConversationState {
  /** null until the first message creates the session. */
  readonly id: string | null;
  readonly items: ReadonlyArray<Item>;
  readonly loading: boolean;
  readonly error?: string;
  /** A run is queued or working. */
  readonly running: boolean;
  /** A tool call waits for the person. */
  readonly waiting: boolean;
  /** The work waits for its model, which can't be reached. */
  readonly wait?: ModelWait;
  /** How full the context was at the latest model request. */
  readonly tokenCount?: number;
  readonly usage?: Usage;
  /** The runs the person's messages started, to find each run's turn in the thread. */
  readonly marks: ReadonlyArray<RunMark>;
  /** What Mitt reported during runs that are over, shown at the end of each run's work. */
  readonly notices: ReadonlyArray<NoticeItem>;
}

/** Where a new session starts: the first message creates it there. */
export interface SessionStart {
  /** The project's folder: opened as a project first if the daemon hasn't yet. One that is on its way is waited for. Without one, a folder is made for the session. */
  readonly root?: string | Promise<string>;
  /** In that folder itself, or in a worktree or sandbox of its own. */
  readonly workspace: Workplace;
  /** Settings the session starts with: the model and thinking chosen before it existed. */
  readonly settings?: Settings;
  /** What it should hand back. */
  readonly expects?: ReadonlyArray<Expectation>;
  /** What other sessions handed over that it goes on from. */
  readonly from?: ReadonlyArray<Carried>;
}

export interface SendOptions {
  /** Wait for the current work to finish instead of joining it. */
  readonly after?: boolean;
  readonly attachments?: ReadonlyArray<Attachment>;
  /** Every file is handed in as well as read, for the agent to pass on. */
  readonly keep?: boolean;
  /** For a new session's first message: where it starts. */
  readonly start?: SessionStart;
}

/** What a message had: its text and its files. */
export interface Unsent {
  readonly text: string;
  readonly files: ReadonlyArray<Attachment>;
}

export interface ConversationHooks {
  onCreated(session: ListedSession): void;
  /** Every run this session had is over: the session list may have changed. */
  onSettled(): void;
  /** Messages that couldn't be sent, or were stopped before they were read: back to the composer. */
  onUnsent(message: Unsent): void;
}

interface Followed {
  readonly runId: string;
  /** Begun by messages that had come too late for the work before it. */
  readonly late: boolean;
  /** The message it works on, and whether it has read that. */
  userKey?: string;
  hasRead: boolean;
  /** Its message is being taken back, or was: its end is no news. */
  withdrawn?: boolean;
  lastSequence: number;
  ready: boolean;
  held: MittEvent[];
  stop: () => void;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
/** The person stopped it themselves, and knows. */
const wasStopped = (error: unknown): boolean => error instanceof DOMException && error.name === "AbortError";
const conversationOf = (run: Run) => run.conversationId ?? run.input?.conversationId;

/** How a run ended, from its last event or the run itself. */
function endOf(outcome: MittEvent | Run): Pick<Run, "output" | "error"> & { readonly status: string } {
  if (!("type" in outcome)) return outcome;
  const { error, output } = outcome.data;
  return { status: outcome.type.slice("run.".length), output: parsed(output), ...(typeof error === "string" ? { error } : {}) };
}

/** Says that a run didn't get to its end. `again`: it can go on. */
const failureOf = (runId: string, why: string | undefined, again: boolean): NoteItem => ({ kind: "note", key: `n:${runId}`, tone: "error", text: describeFailure(why), ...(again ? { again } : {}), ...(isPlanUsedUp(why) ? { usage: true } : {}) });

/** An event's output is an object, or one written as text. */
function parsed(output: unknown): Run["output"] {
  if (typeof output !== "string") return output as Run["output"];
  try {
    return JSON.parse(output) as Run["output"];
  } catch {
    return undefined;
  }
}

/**
 * One session on the page: loads its transcript, follows its runs live
 * (including ones started elsewhere, like the CLI), sends, stops, and
 * answers approvals. React reads it through subscribe/getState.
 */
export class ConversationController {
  private state: ConversationState;
  private readonly listeners = new Set<() => void>();
  private readonly followed = new Map<string, Followed>();
  private pending: MittEvent[] = [];
  /** Cancels the scheduled flush, if one is scheduled. */
  private frame: (() => void) | undefined;
  /** What didn't work last, or that it was stopped: said at the end of the thread. */
  private notes: Item[] = [];
  /** What hooks refused since the person last wrote, each message with why. */
  private refused: Item[] = [];
  private readonly reports = new Reports();
  private readonly allowances = new Allowances();
  /** The messages being sent. Until their run is followed the transcript doesn't have them, so it isn't read for its own sake. */
  private readonly sending = new Set<string>();
  /** The ones on their way to the daemon by now, each until it is there. */
  private readonly delivering = new Map<string, Promise<void>>();
  /** They go one after the other: the first may have to wait for its project, and none overtakes one with large files. */
  private line: Promise<void> = Promise.resolve();
  /** The session that the first message makes. */
  private making: Promise<string> | undefined;
  /** What it goes on from, and the message that told its agent, once one has. */
  private carried: { readonly from: ReadonlyArray<Carried>; readonly toldBy?: string } = { from: [] };
  private disposed = false;

  /** The session's project: known from the start for a session that exists, set by the first message of a new one. */
  private project: string | undefined;

  constructor(
    session: { readonly projectId: string; readonly sessionId: string } | null,
    private readonly hub: EventHub,
    private readonly hooks: ConversationHooks,
  ) {
    this.project = session?.projectId;
    const id = session?.sessionId ?? null;
    this.state = { id, items: [], loading: id !== null, running: false, waiting: false, marks: [], notices: [] };
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", this.onVisibility);
    if (id) void this.load();
  }

  /** Only asked for once there is a session, which has its project by then. */
  private get agentId(): string {
    if (!this.project) throw new Error("This session has no project yet.");
    return this.project;
  }

  /** Coming back to the tab applies whatever arrived meanwhile. */
  private readonly onVisibility = (): void => {
    if (!document.hidden) this.flush();
  };

  get id(): string | null {
    return this.state.id;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getState = (): ConversationState => this.state;

  private set(patch: Partial<ConversationState>): void {
    if (this.disposed) return;
    const next = { ...this.state, ...patch };
    const items = next.items;
    this.state = {
      ...next,
      running: this.followed.size > 0,
      waiting: items.some((item) => item.kind === "tool" && item.approval?.status === "pending"),
    };
    for (const listener of this.listeners) listener();
  }

  dispose(): void {
    this.disposed = true;
    this.frame?.();
    this.frame = undefined;
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", this.onVisibility);
    for (const run of this.followed.values()) run.stop();
    this.followed.clear();
  }

  // ── Loading ────────────────────────────────────────────────────────────────

  async load(): Promise<void> {
    const id = this.state.id;
    if (!id) return;
    try {
      const [transcript, mine, approvals, session] = await Promise.all([
        api.transcript(this.agentId, id),
        api.sessionRuns(id),
        api.pendingApprovals(),
        api.session(this.agentId, id).catch(() => undefined),
      ]);
      if (this.disposed) return;
      if (session) this.allowances.read(session.settings);
      // A daemon that has started again doesn't tell how the runs it was at before ended; its record does.
      for (const run of mine) {
        this.reports.mark(run);
        const followed = ACTIVE.has(run.status) ? undefined : this.followed.get(run.id);
        if (followed) await this.finish(followed, run);
      }
      const cut = this.sending.size === 0 ? cutOff(mine) : undefined;
      // One that hadn't read its message has nothing to go on with: what was written is in the composer again.
      if (cut) this.notes = [failureOf(cut.id, cut.error, !cut.message || transcript.messages.some(({ sender, text }) => sender === "user" && text.includes(cut.message!)))];
      this.set({ ...this.stored(transcript, approvals), marks: this.reports.marks, loading: false, error: undefined });
      void this.loadRunEvents(mine);
      const active = mine.filter((run) => ACTIVE.has(run.status)).sort((a, b) => (a.createdAt ?? "").localeCompare(b.createdAt ?? ""));
      for (const run of active) await this.follow(run, false);
    } catch (error) {
      this.set({ loading: false, error: error instanceof ApiError && error.status === 404 ? "This session doesn't exist in this project." : message(error) });
    }
  }

  /** Replaces the live view with the stored transcript, once no run is going. */
  private async refresh(): Promise<void> {
    const id = this.state.id;
    if (!id || this.followed.size > 0 || this.sending.size > 0) return;
    try {
      const [transcript, approvals] = await Promise.all([api.transcript(this.agentId, id), api.pendingApprovals()]);
      if (this.disposed || this.followed.size > 0 || this.sending.size > 0) return;
      this.set(this.stored(transcript, approvals));
    } catch {
      // Keep the live view; the next load corrects it.
    }
  }

  /** The thread as the transcript has it, with what the page knows that the transcript doesn't. */
  private stored(transcript: Transcript, approvals: ReadonlyArray<Approval>): Partial<ConversationState> {
    const open = approvals.filter((approval) => approval.conversationId === this.state.id);
    const usage = transcript.tokenConsumption;
    const items = this.reports.over(withApprovals(fromTranscript(transcript.messages), open));
    return {
      items: withUnread([...items, ...this.refused, ...this.notes], this.state.items, this.sending),
      notices: this.reports.notices,
      // The meter shows how full the context is; the spend since the last summary would overstate it many times.
      ...(transcript.contextTokens !== undefined ? { tokenCount: transcript.contextTokens } : {}),
      ...(usage ? { usage: { input: usage.tokens_in, output: usage.tokens_out } } : {}),
    };
  }

  /**
   * What this session's recent runs reported, from Foundry's event log, which
   * the daemon keeps across restarts.
   */
  private async loadRunEvents(runs: ReadonlyArray<Run>): Promise<void> {
    const recent = [...runs].sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? "")).slice(0, REPORTED_RUNS);
    const events = await Promise.all(recent.map((run) => api.runSystemEvents(run.id).catch(() => [])));
    if (this.disposed) return;
    const news = recent.map((run, index) => this.reports.read(run, events[index]!));
    if (news.includes(true)) this.set({ items: this.reports.over(this.state.items), notices: this.reports.notices });
  }

  // ── Following runs ─────────────────────────────────────────────────────────

  /** A run in this session that this page didn't start (the CLI, a resumed approval). */
  adopt(run: Run): void {
    if (conversationOf(run) !== this.state.id || this.followed.has(run.id)) return;
    // A late run begins by itself, right after the one before: nobody may have seen yet what that one's hooks refused.
    this.set({ items: cameLate(run) ? this.withoutNotes() : this.withoutOld() });
    void this.follow(run, false);
  }

  private async follow(run: Run, ours: boolean, userKey?: string): Promise<void> {
    if (this.followed.has(run.id) || this.disposed) return;
    const followed: Followed = { runId: run.id, late: cameLate(run), ...(userKey ? { userKey } : {}), hasRead: false, lastSequence: 0, ready: ours, held: [], stop: () => undefined };
    this.followed.set(run.id, followed);
    followed.stop = this.hub.followRun(run.id, (event) => this.receive(followed, event));
    // Its turn is found by its message, once it has started.
    this.reports.mark(run);
    this.set({ marks: this.reports.marks });

    if (!ours) {
      // The transcript has everything up to the run's last model request;
      // its events since then (streamed text, results, approvals) are missing.
      try {
        const history = await api.runEvents(run.id);
        const lastRequest = history.reduce((last, event) => (event.type === "agent.model_request" ? event.sequence : last), 0);
        followed.hasRead = history.some(({ type }) => READ_EVENTS.has(type));
        const inLine = this.followed.size > 1 && !history.some(({ type }) => type === "run.started");
        const { items, key } = withMessageOf(run, this.state.items, { hasRead: followed.hasRead, queued: inLine });
        followed.userKey = key;
        this.set({ items });
        followed.held.push(...history.filter((event) => event.sequence >= lastRequest));
      } catch {
        // Follow from here on.
      }
      followed.ready = true;
      const held = followed.held.sort((a, b) => a.sequence - b.sequence);
      followed.held = [];
      for (const event of held) this.receive(followed, event);
    }

    // It may have ended before the stream caught it.
    try {
      const current = await api.run(run.id);
      if (!ACTIVE.has(current.status) && this.followed.has(run.id)) await this.finish(followed, current);
    } catch {
      // The stream will say.
    }
  }

  private receive(followed: Followed, event: MittEvent): void {
    if (!followed.ready) {
      followed.held.push(event);
      return;
    }
    if (event.sequence <= followed.lastSequence) return;
    followed.lastSequence = event.sequence;
    if (event.type === "run.started") {
      if (followed.userKey) this.set({ items: begun(this.state.items, followed.userKey) });
      if (this.reports.begun(followed.runId, event.timestamp)) this.set({ marks: this.reports.marks });
    }
    if (event.type === TAKEN_BACK && event.data.messageId === undefined) {
      followed.withdrawn = true;
      this.takeOut((item) => item.key === followed.userKey);
    }
    followed.hasRead ||= READ_EVENTS.has(event.type);
    this.reports.hear(event);
    this.pending.push(event);
    if (TERMINAL_EVENTS.has(event.type)) {
      this.flush();
      void this.finish(followed, event);
      return;
    }
    if (NOW_EVENTS.has(event.type)) {
      this.flush();
      return;
    }
    this.scheduleFlush();
  }

  /** At the next frame; on a timer while the tab is hidden, where frames stop. */
  private scheduleFlush(): void {
    if (this.frame) return;
    if (document.hidden) {
      const timer = setTimeout(() => this.flush(), HIDDEN_FLUSH_MS);
      this.frame = () => clearTimeout(timer);
    } else {
      const frame = requestAnimationFrame(() => this.flush());
      this.frame = () => cancelAnimationFrame(frame);
    }
  }

  private flush(): void {
    this.frame?.();
    this.frame = undefined;
    if (this.pending.length === 0) return;
    const events = this.pending;
    this.pending = [];
    // Messages sent into the work stay below it until Mitt reads them;
    // what it does after that goes under them, as the transcript will have it.
    let { items, wait } = this.state;
    let batch: MittEvent[] = [];
    const apply = () => {
      if (batch.length) items = applyEvents(items, batch);
      batch = [];
    };
    for (const event of events) {
      wait = waitAfter(wait, event);
      if (event.type === "agent.event_received") items = joinedFrom(items, event.data);
      items = withoutTaken(items, event);
      const now = settledBy(event);
      if (now) {
        apply();
        items = settled(items, now);
      }
      batch.push(event);
    }
    apply();
    this.set({ items, wait });
    for (const call of this.allowances.among(items)) void this.decide(call, "approve");
  }

  private async finish(followed: Followed, outcome: MittEvent | Run): Promise<void> {
    if (!this.followed.has(followed.runId)) return;
    followed.stop();
    this.followed.delete(followed.runId);
    const { status, output, error } = endOf(outcome);
    if (this.state.wait?.runId === followed.runId) this.set({ wait: undefined });
    const isWithdrawn = followed.withdrawn && status === "cancelled";
    if (status !== "completed" && !isWithdrawn) this.takeBack(followed, status === "cancelled");
    if (status === "failed" || status === "timeout") {
      const why = error || (await api.run(followed.runId).then((run) => run.error, () => undefined));
      this.notes = [failureOf(followed.runId, why, followed.hasRead || followed.late || !followed.userKey)];
    } else if (isWithdrawn) {
      // It never was work: what was said last still holds.
    } else if (status === "cancelled") {
      this.notes = [{ kind: "note", key: `n:${followed.runId}`, tone: "quiet", text: "Stopped." }];
    } else if (output?.status === "suspended") {
      this.notes = [];
    }
    // What Mitt reported stays with the run's turn once the thread is rebuilt from the transcript;
    // what a hook refused isn't there, and stays at the end.
    const refused = refusedIn(this.state.items, followed);
    this.refused = [...this.refused, ...refused];
    this.reports.keep(this.state.items.filter((item): item is NoticeItem => item.kind === "notice" && item.runId === followed.runId && !refused.includes(item)));
    this.set({});
    if (this.followed.size === 0) {
      await this.refresh();
      this.hooks.onSettled();
    }
  }

  /**
   * A run ended before it had read its message, so nothing answers that one,
   * unless it was late already: that is kept for the next run. Once all work
   * was stopped, nothing reads what was sent into it either.
   */
  private takeBack({ userKey, hasRead, late }: Followed, stopped: boolean): void {
    if (late && !hasRead && !stopped) return this.set({ items: leftOver(this.state.items, userKey) });
    const dropped = stopped && this.followed.size === 0;
    this.giveBack((item) => (item.key === userKey && !hasRead) || (dropped && item.joining !== undefined));
  }

  /** Takes messages out of the thread; what was written here goes back to the composer. */
  private giveBack(which: (item: UserItem) => boolean): void {
    const ours = this.takeOut(which).filter(isOurs);
    if (ours.length) this.hooks.onUnsent({ text: ours.flatMap(({ text }) => (text ? [text] : [])).join("\n\n"), files: ours.flatMap(({ files = [] }) => files) });
  }

  /** Takes messages out of the thread, and answers with them. */
  private takeOut(which: (item: UserItem) => boolean): UserItem[] {
    const gone = this.state.items.filter((item): item is UserItem => item.kind === "user" && which(item));
    if (gone.length === 0) return [];
    // Nobody read what went with it: the next message tells it again.
    if (gone.some(({ key }) => key === this.carried.toldBy)) this.carried = { from: this.carried.from };
    this.set({ items: this.state.items.filter((item) => !(item.kind === "user" && which(item))) });
    return gone;
  }

  // ── Acting ─────────────────────────────────────────────────────────────────

  /**
   * While Mitt works, a message joins that work at its next step, unless
   * `after` asks for it to wait and run once the work is done.
   */
  async send(text: string, mode: Mode, { after = false, attachments = [], keep = false, start }: SendOptions = {}): Promise<void> {
    const body = text.trim();
    if (!body && attachments.length === 0) return;
    const contentFor = async (id: string) => {
      const from = this.untold().map(fromOf);
      return withBeside(await messageParts(body, attachments, (file) => api.upload(id, file), keep), from.length ? await api.handOn(id, from) : []);
    };
    const carried = (start?.from ?? this.untold()).map(({ title }) => ({ name: title, about: "From another session", elsewhere: true as const }));
    const shown = {
      text: body,
      ...(attachments.length + carried.length ? { attachments: [...attachments.map(shownAttachment), ...carried] } : {}),
      ...(attachments.length ? { files: attachments } : {}),
      ...(attachments.some((attachment) => attachment.kind === "image")
        ? { images: attachments.flatMap((attachment) => (attachment.kind === "image" && attachment.preview ? [attachment.preview] : [])) }
        : {}),
    };
    let why: string | undefined;
    if (!after && this.followed.size > 0 && this.state.id) {
      if (attachmentsWeight(attachments) <= INJECT_BYTES) return this.inject(this.state.id, contentFor, shown, mode);
      why = "Files this large can't join work in progress.";
    }
    const key = `u:${crypto.randomUUID()}`;
    this.say({ kind: "user", key, ...shown, queued: this.followed.size > 0 || this.sending.size > 0, ...(why ? { why } : {}) });
    this.sending.add(key);
    const deliver = async () => {
      try {
        const id = this.state.id ?? (await (this.making ??= this.make(titleFrom(body || attachments[0]!.name), start)));
        await this.keepMode(id, mode);
        const run = await api.send(this.agentId, id, await contentFor(id), mode);
        this.told(key);
        await this.follow(run, true, key);
      } catch (error) {
        // Without a session, nothing that was written after it can go either.
        const gone = this.state.id || this.making ? new Set([key]) : new Set(this.sending);
        this.giveBack((item) => gone.has(item.key));
        for (const each of gone) this.sending.delete(each);
        if (!wasStopped(error)) this.complain("Couldn't send", error);
      }
    };
    // By then it may have gone back to the composer with the one before it, or been taken back.
    return (this.line = this.line.then(() => (this.sending.has(key) ? this.delivers(key, deliver) : undefined)));
  }

  /** Sends a message; one that is taken back meanwhile waits for that. */
  private delivers(key: string, send: () => Promise<void>): Promise<void> {
    const delivery = send().finally(() => {
      this.sending.delete(key);
      this.delivering.delete(key);
    });
    this.delivering.set(key, delivery);
    return delivery;
  }

  /** The session of the first message, where that says it starts. */
  private async make(title: string, start: SessionStart | undefined): Promise<string> {
    try {
      if (!start) throw new Error("choose a project for the session first.");
      // Opening it is harmless for a project the daemon has, and makes one of a new folder.
      const project = start.root === undefined ? await api.openNew(title) : await api.reopen(await start.root);
      const session = await api.createSession(project.id, title, start.workspace);
      if (start.settings && Object.keys(start.settings).length) await api.configureSession(project.id, session.id, start.settings);
      if (start.expects?.length) await api.expect(session.id, start.expects);
      this.carried = { from: start.from ?? [] };
      this.project = project.id;
      this.set({ id: session.id });
      this.hooks.onCreated({ ...session, instance: { id: project.id, name: project.name, root: project.root, ...(project.made ? { made: project.made } : {}) }, running: true });
      return session.id;
    } catch (error) {
      this.making = undefined;
      throw error;
    }
  }

  private inject(id: string, contentFor: (id: string) => Promise<string | ContentPart[]>, shown: Pick<UserItem, "text" | "attachments" | "files" | "images">, mode: Mode): Promise<void> {
    const eventId = `m-${crypto.randomUUID()}`;
    const key = `u:${eventId}`;
    this.say({ kind: "user", key, ...shown, joined: true, joining: eventId });
    this.sending.add(key);
    return this.delivers(key, async () => {
      try {
        await this.keepMode(id, mode);
        const receipt = await api.inject(this.agentId, id, eventId, await contentFor(id), mode);
        this.told(key);
        // The work ended just before: the message started the next run.
        if (receipt.runId && !this.followed.has(receipt.runId)) await this.follow(await api.run(receipt.runId), true, key);
      } catch (error) {
        this.giveBack((item) => item.key === key);
        this.complain("Couldn't send", error);
      }
    });
  }

  /** Brings the last message that Mitt hasn't read back to the composer. False when there is none. */
  recall(): boolean {
    const last = this.state.items.findLast((item): item is UserItem => isUnread(item) && !item.leaving);
    if (last) void this.withdraw(last.key, true);
    return last !== undefined;
  }

  /** Takes back a message that Mitt hasn't read: to the composer, to `edit` it, or for good. */
  async withdraw(key: string, edit: boolean): Promise<void> {
    const waiting = this.unreadOne(key);
    if (!waiting || waiting.leaving) return;
    if (this.sending.has(key) && !this.delivering.has(key)) {
      this.sending.delete(key);
      this.takenBack(waiting, edit);
      return;
    }
    this.leaves(key, true);
    // One that couldn't be sent is back in the composer by itself.
    await this.delivering.get(key);
    const item = this.unreadOne(key);
    if (!item || !this.state.id) return this.leaves(key, false);
    const event = unreadEvent(item);
    const run = event === undefined ? [...this.followed.values()].find(({ userKey }) => userKey === key) : undefined;
    const which = event !== undefined ? { event } : run && { run: run.runId };
    if (run) run.withdrawn = true;
    const answer = which ? await api.takeBack(this.state.id, which).catch((error: unknown) => ({ taken: false as const, error })) : { taken: false as const };
    if (answer.taken) return this.takenBack(item, edit, answer.message);
    if (run) run.withdrawn = false;
    // It was stopped meanwhile, which gives back what wasn't read.
    if (run && !this.followed.has(run.runId)) return this.giveBack((one) => one.key === key);
    this.leaves(key, false);
    if ("error" in answer) this.complain("Couldn't take it back", answer.error);
    else this.remark("Too late to take that back: Mitt is reading it.");
  }

  private unreadOne(key: string): UserItem | undefined {
    return this.state.items.find((item): item is UserItem => item.key === key && isUnread(item));
  }

  private leaves(key: string, leaving: boolean): void {
    this.set({ items: this.state.items.map((item) => (item.kind === "user" && item.key === key ? { ...item, leaving } : item)) });
  }

  /** `message`: as the daemon had it. This page has only the beginning of one that was sent from elsewhere, and none of its files. */
  private takenBack(item: UserItem, edit: boolean, message?: unknown): void {
    this.takeOut(({ key }) => key === item.key);
    if (item.key === this.carried.toldBy) this.carried = { from: this.carried.from };
    if (!edit) return;
    const whole = isOurs(item) ? item : (messageAsSent(item.key, message) ?? item);
    this.hooks.onUnsent({ text: whole.text, files: item.files ?? [] });
    if (!isOurs(item) && (whole.attachments?.length || whole.images?.length)) this.remark("Only its words came back. Add its files again.");
  }

  /** What it goes on from that no message has told its agent yet. */
  private untold(): ReadonlyArray<Carried> {
    return this.carried.toldBy === undefined ? this.carried.from : [];
  }

  private told(key: string): void {
    if (this.carried.toldBy === undefined) this.carried = { from: this.carried.from, toldBy: key };
  }

  private say(item: UserItem): void {
    this.set({ items: waitingLast([...this.withoutOld(), item]) });
  }

  /** The thread without what was said last: a new message makes that old. */
  private withoutOld(): Item[] {
    const old = new Set(this.refused.map(({ key }) => key));
    this.refused = [];
    return this.withoutNotes().filter(({ key }) => !old.has(key));
  }

  private withoutNotes(): Item[] {
    this.notes = [];
    return this.state.items.filter(({ kind }) => kind !== "note");
  }

  /** Says at the end of the thread what didn't work. */
  private complain(what: string, error: unknown): void {
    this.remark(`${what}: ${message(error)}`, "error");
  }

  private remark(text: string, tone: NoteItem["tone"] = "quiet"): void {
    const items = this.withoutNotes();
    this.notes = [{ kind: "note", key: `n:${Date.now()}`, tone, text }];
    this.set({ items: [...items, ...this.notes] });
  }

  /** Stops what the session is doing. What it hadn't read comes back as its runs end. */
  async stop(): Promise<void> {
    if (!this.state.id) return;
    // What it asked goes with it, at once.
    const asked = this.state.items.flatMap((item) => (item.kind === "tool" && item.approval?.status === "pending" ? [item.approval.id] : []));
    this.setApprovals(asked, "cancelled");
    try {
      await api.stopSession(this.state.id);
    } catch (error) {
      this.setApprovals(asked, "pending");
      this.complain("Couldn't stop", error);
    }
  }

  /** Has work that waits for its model try at once, and work that was cut off go on. */
  async again(): Promise<void> {
    const { id, wait } = this.state;
    if (!id) return;
    this.set({ items: this.withoutNotes(), ...(wait ? { wait: { ...wait, until: 0 } } : {}) });
    try {
      const { runId } = await api.again(this.agentId, id);
      if (runId && !this.followed.has(runId)) await this.follow(await api.run(runId), false);
    } catch (error) {
      this.complain("Couldn't try again", error);
    }
  }

  /** Answers a call, and with "always" every one like it (see `Allowances`). */
  async decide(tool: ToolItem, decision: "approve" | "deny", always = false): Promise<void> {
    const approval = tool.approval;
    if (!approval || approval.status !== "pending") return;
    this.setApprovals([approval.id], decision === "approve" ? "approved" : "denied");
    try {
      if (always && decision === "approve") await this.allowances.add(tool, approval, this.agentId, this.state.id);
      await api.decide(approval.id, decision);
    } catch (error) {
      this.setApprovals([approval.id], "pending");
      this.complain("Couldn't answer", error);
    }
  }

  /** The session keeps the mode last chosen in any client: Mitt reads it at each call. */
  private async keepMode(id: string, mode: Mode): Promise<void> {
    await api.configureSession(this.agentId, id, { [MODE_SETTING]: mode }).catch(() => undefined);
  }

  private setApprovals(ids: ReadonlyArray<string>, status: Approval["status"]): void {
    this.set({
      items: this.state.items.map((item) =>
        item.kind === "tool" && item.approval && ids.includes(item.approval.id) ? { ...item, approval: { ...item.approval, status } } : item,
      ),
    });
  }
}
