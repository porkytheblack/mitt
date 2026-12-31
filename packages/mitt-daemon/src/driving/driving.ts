import { randomUUID } from "node:crypto";
import type { FoundryApproval } from "glove-foundry";
import type { ProjectInstance } from "../app.js";
import { InvalidRequestError, NotFoundError, ReservedError } from "../errors.js";
import { recordOf, type RunHistory, type RunRecord } from "../history/index.js";
import { InTurn } from "../in-turn.js";
import { mergeSettings } from "../settings.js";
import type { StandingAgents } from "../standing-agents.js";
import { PROJECT_WORKSPACE, type Thread, type Threads } from "../threads.js";
import { trustChanged } from "../instances.js";
import { describe, noteOn, type Describing } from "./describe.js";
import { Looks, isLive, type Look } from "./look.js";
import { arrival } from "./arrival.js";
import type { AnswerRequest, MessageRequest, StartRequest } from "./requests.js";
import type { ThreadState } from "./state.js";
import { stopThread } from "./stopping.js";
import { Telling } from "./telling.js";
import { waitUntil, type Patience } from "./wait.js";
import { WaitingMessages, type TakenBack, type WaitingMessage } from "./waiting-messages.js";
import { Wants } from "./wants.js";
import { titleOf } from "./words.js";

export interface Started {
  readonly instance: ProjectInstance;
  readonly thread: Thread;
  /** The turn its message started; none without one. */
  readonly run?: RunRecord;
}

/** The turn the message started; or it joined the one under way, whose agent reads it at its next step. */
export type Said = { readonly run: RunRecord; readonly joined?: undefined } | { readonly joined: true; readonly run?: undefined };

export interface Answered {
  /** How it stands now. */
  readonly status: FoundryApproval["status"];
  /** Someone else had settled it, or it had run out: this answer changed nothing. */
  readonly already?: true;
}

export interface Waiting extends Patience {
  /** What whoever waits knows of: approvals they won't answer, and turns that ended. Those are no reason to stop waiting. */
  readonly known?: ReadonlyArray<string>;
  /** Whether it is also a reason to stop that the thread would use something that isn't allowed, unless `known` has its key. */
  readonly wants?: true;
}

export interface DrivingServices extends Describing {
  readonly threads: Threads;
  readonly runs: RunHistory;
  readonly standing: StandingAgents;
  /** Where it keeps who is to be told of which thread. */
  readonly tellingDir: string;
  log(line: string): void;
}

/**
 * Threads as someone who isn't there to watch works with them: a program or
 * another agent, on this machine or not. Each thing they need is one request.
 */
export class Driving {
  private readonly looks: Looks;
  /** What is asked of one thread, one after another: the second of two messages at once joins the turn the first one starts. */
  private readonly asked = new InTurn();
  private readonly telling: Telling;
  private readonly wants = new Wants();
  private readonly waiting: WaitingMessages;

  constructor(private readonly services: DrivingServices) {
    this.looks = new Looks(services.runtime, services.runs);
    this.waiting = new WaitingMessages(services.runtime, this.looks);
    this.telling = new Telling({
      runtime: services.runtime,
      dir: services.tellingDir,
      look: (threadId, waiting) => this.state(threadId, waiting),
      log: services.log,
    });
  }

  /** Goes on telling threads of others, as the last daemon was. */
  resume(): Promise<void> {
    return this.telling.resume();
  }

  /** Stops telling, until the next daemon goes on with it. */
  close(): Promise<void> {
    return this.telling.stop();
  }

  /** A thread would use something the person hasn't allowed in its project. */
  wanted(instanceId: string, threadId: string, key: string): void {
    if (this.wants.add(threadId, key)) this.services.runtime.observability.append(trustChanged(instanceId, threadId));
  }

  /** Makes a thread in a project and sends it its first message. What is asked for is checked before anything is made. */
  async start({ root, create, knownOnly, title, workspace, settings, expects, message, context, tell }: StartRequest): Promise<Started> {
    const { runtime, instances, threads, plugins } = this.services;
    const called = title ?? (message && titleOf(message));
    if (root === undefined && workspace !== undefined && workspace !== PROJECT_WORKSPACE) {
      throw new InvalidRequestError(`A new folder has nothing in it that a ${workspace} could start from: leave workspace out, or say which project.`);
    }
    const expecting = expects && plugins.expecting(expects);
    if (settings) mergeSettings({}, settings);
    const listener = tell === undefined ? undefined : await this.listening(tell);
    const instance = root === undefined ? await instances.openNew(called ?? "") : await instances.open(root, { create, knownOnly });
    const thread = await threads.create(instance, { title: called, workspace, settings });
    await expecting?.(thread.id);
    if (message === undefined) return { instance, thread };
    const run = recordOf(await runtime.send(instance.id, thread.id, message, { context }));
    if (listener) await this.telling.watch(thread.id, listener);
    return { instance, thread, run };
  }

  /** Sends a thread a message: it starts a turn, or joins the one under way. */
  async say(threadId: string, request: MessageRequest): Promise<Said> {
    const { expects, tell } = request;
    if (tell === threadId) throw new InvalidRequestError("A thread isn't told how it gets on itself.");
    const expecting = expects && this.services.plugins.expecting(expects);
    const { instance } = await this.services.threads.find(threadId);
    const listener = tell === undefined ? undefined : await this.listening(tell);
    return this.asked.run(threadId, async () => {
      const said = await this.send(instance, threadId, request, expecting);
      if (listener) await this.telling.watch(threadId, listener);
      return said;
    });
  }

  private async send(instance: ProjectInstance, threadId: string, { message, settings, context }: MessageRequest, expecting?: (threadId: string) => Promise<unknown>, eventId: string = randomUUID()): Promise<Said> {
    const { app, runtime, threads } = this.services;
    const thread = settings ? await threads.configure(instance, threadId, settings) : await threads.thread(instance, threadId);
    await expecting?.(threadId);
    const { run } = await this.looks.at(threadId);
    if (!run || !isLive(run)) this.wants.keep(threadId, new Set());
    if (!run || !isLive(run)) return { run: recordOf(await runtime.send(instance.id, threadId, message, { context })) };

    const content = typeof message === "string" ? message : [...message];
    const event = { id: eventId, content, ...(app.joining?.({ settings: thread.settings, context }) ?? { source: "daemon:client" }) };
    const sent = new Date().toISOString();
    const { runId } = await runtime.emitEvent({ agentId: instance.id, conversationId: threadId }, event, { whenIdle: "wake" });
    if (runId === undefined) this.looks.sentUnheard(threadId, sent);
    // The turn may have ended meanwhile: then the message has started one after all.
    const next = runId === undefined || runId === run.id ? null : await runtime.getRun(runId);
    return next && next.createdAt >= sent ? { run: recordOf(next) } : { joined: true };
  }

  /**
   * Answers a call that waits, or allows something the project may not have
   * yet, by its key. One that was settled in the meantime is told as that:
   * whoever came first has decided, and a message with the answer isn't sent.
   */
  async answer(threadId: string, { approvalId, decision, message, context, tell }: AnswerRequest): Promise<Answered> {
    const { runtime, threads } = this.services;
    if (tell === threadId) throw new InvalidRequestError("A thread isn't told how it gets on itself.");
    const { instance, thread } = await threads.find(threadId);
    const listener = tell === undefined ? undefined : await this.listening(tell);
    const say = async (eventId?: string) => {
      if (message !== undefined) await this.send(instance, threadId, { message, ...(context ? { context } : {}) }, undefined, eventId);
      if (listener) await this.telling.watch(threadId, listener);
    };
    return this.asked.run(threadId, async () => {
      const approval = await runtime.getApproval(approvalId);
      if (approval?.conversationId !== threadId) {
        const answered = await this.answerTrust(instance, thread, approvalId, decision);
        if (!answered.already) await say();
        return answered;
      }
      if (approval.status !== "pending") return { status: approval.status, already: true };
      if (decision === "approve") {
        const { reserved, reason } = await noteOn(this.services, approval, instance, thread);
        if (reserved) throw new ReservedError(`Only the person can allow this${reason ? `: ${reason}` : ""}. You can deny it.`);
      }
      // A turn that waits has the message there by the time it goes on. One that ended is begun by the answer, and the message joins it.
      const isAtWork = !approval.suspendedAt;
      if (isAtWork) {
        const eventId = randomUUID();
        const arrived = message === undefined ? undefined : arrival(runtime, eventId);
        await say(eventId);
        await arrived;
      }
      try {
        const { status } = await runtime.resolveApproval(approvalId, decision);
        if (!isAtWork) await say();
        return { status };
      } catch (error) {
        const now = await runtime.getApproval(approvalId);
        if (!now || now.status === "pending") throw error;
        return { status: now.status, already: true };
      }
    });
  }

  /** Denied, it stays as it is: the thread works without it, and the person may still allow it. */
  private async answerTrust(instance: ProjectInstance, thread: Thread, key: string, decision: AnswerRequest["decision"]): Promise<Answered> {
    const { instances } = this.services;
    const workspace = instances.threadWorkspace(instance, thread);
    const item = (await instances.trust(instance, workspace)).find((one) => one.key === key);
    if (!item) throw new NotFoundError(`This thread has no approval ${key}.`);
    if (item.allowed) return { status: "approved", already: true };
    if (decision === "deny") return { status: "denied" };
    if (!item.delegable) throw new ReservedError(`Only the person can allow this: it is from ${item.source}. The work goes on without it.`);
    await instances.allow(instance, [key], workspace);
    return { status: "approved" };
  }

  /** Stops what a thread is doing, and voids what it waits for and what it hasn't read. */
  async stop(threadId: string): Promise<{ readonly stopped: boolean }> {
    await this.known(threadId);
    return this.asked.run(threadId, async () => ({ stopped: await stopThread(this.services.runtime, this.looks, threadId) }));
  }

  /** Takes back a message that no turn has read yet. */
  async takeBack(threadId: string, which: WaitingMessage): Promise<TakenBack> {
    await this.known(threadId);
    return this.waiting.takeBack(threadId, which);
  }

  /** A turn is about to read a message that was sent while it worked; false when that was taken back. */
  async reads(threadId: string, eventId: string): Promise<boolean> {
    await this.known(threadId);
    return this.waiting.reads(threadId, eventId);
  }

  /** Refuses a thread that is neither a project's nor a standing agent's. */
  private async known(threadId: string): Promise<void> {
    const { threads, standing } = this.services;
    if (!(await standing.withThread(threadId))) await threads.find(threadId);
  }

  /** Ends a thread that isn't at work: what it waits for is void, nobody is told of it any more, and `remove` does the rest before anything else is asked of it. */
  async end(threadId: string, remove: () => Promise<void>): Promise<void> {
    const { runtime } = this.services;
    await this.asked.run(threadId, async () => {
      if ((await this.looks.live(threadId)).length) throw new InvalidRequestError("It is at work. Stop it first.");
      await stopThread(runtime, this.looks, threadId);
      await this.telling.forget(threadId);
      this.wants.keep(threadId, new Set());
      this.waiting.forget(threadId);
      await remove();
    });
  }

  /** How a thread stands; with `waiting`, once it stops working or needs someone, or the time is up. */
  async state(threadId: string, waiting?: Waiting): Promise<ThreadState> {
    const { runtime, threads } = this.services;
    await threads.find(threadId);
    const look = () => this.looks.at(threadId);
    const known = new Set(waiting?.known);
    const wantsMore = () => waiting?.wants === true && [...this.wants.of(threadId)].some((key) => !known.has(key));
    const isNew = ({ state, run, approvals }: Look) => (state === "waiting" ? approvals.some(({ id }) => !known.has(id)) : !(run && known.has(run.id)));
    const settled = (seen: Look) => (seen.state !== "working" && isNew(seen)) || wantsMore();
    const seen = await (waiting ? waitUntil(look, settled, runtime, waiting) : look());
    const { instance, thread } = await threads.find(threadId);
    const described = await describe(this.services, instance, thread, seen, this.wants.of(threadId));
    // What was allowed since, or isn't the project's any more, is wanted no longer.
    this.wants.keep(threadId, new Set(described.untrusted?.map(({ key }) => key)));
    return described;
  }

  /** The thread that is to be told of another one: a project's, or a standing agent's. */
  private async listening(threadId: string): Promise<{ readonly agentId: string; readonly conversationId: string }> {
    const { standing, threads } = this.services;
    const agentId = (await standing.withThread(threadId))?.id ?? (await threads.find(threadId)).instance.id;
    return { agentId, conversationId: threadId };
  }
}
