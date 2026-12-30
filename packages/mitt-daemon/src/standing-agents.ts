import type { AgentInstance, Conversation, FoundryEvent, FoundryRun, FoundryRuntime } from "glove-foundry";
import { NotFoundError } from "./errors.js";
import { InTurn } from "./in-turn.js";
import { mergeSettings, settingsOf, type Settings } from "./settings.js";
import { ENDINGS } from "./turns.js";

/** An agent of the app that belongs to no project: there is one of it, whose threads go on for as long as the daemon's data does. */
export interface StandingAgent {
  /** The definition it is an instance of, such as "assistant". */
  readonly route: string;
  /** Names it for clients, and its first thread. It stays the same: under another one it is another agent, with nothing said yet. */
  readonly id: string;
  /** What it is called until someone calls it something else. */
  readonly name: string;
  /** What its settings begin as. */
  readonly settings?: Settings;
}

/** One of a standing agent's threads. They have their own messages; its name, its settings and what the app keeps for it are the same in all. */
export interface StandingThread {
  readonly id: string;
  readonly title?: string;
  readonly createdAt: string;
  /** When somebody last wrote in it, or a turn in it last ended. */
  readonly updatedAt: string;
  /** A run in it is queued, working, or waiting on the person. */
  readonly running: boolean;
}

/** A standing agent as clients see it. */
export interface StandingState {
  readonly id: string;
  readonly route: string;
  readonly name: string;
  /** The Foundry workspace it is in, by itself. */
  readonly workspaceId: string;
  /** The thread it is at: the one opened last. It hears there of what belongs to no thread. */
  readonly threadId: string;
  /** All of its threads, the latest first. */
  readonly threads: ReadonlyArray<StandingThread>;
  /** What clients keep on it for the app to read. */
  readonly settings: Settings;
  /** A run of it is queued, working, or waiting on the person, in any thread. */
  readonly running: boolean;
}

export interface StandingChange {
  readonly name?: string;
  /** Merged into its settings; `null` removes a key. */
  readonly settings?: Settings;
}

/** Something an agent is told by the app: it joins the turn under way, or starts one. */
export interface AgentNews {
  readonly id: string;
  /** Where it comes from, by which the app knows how to put it to the agent. */
  readonly source: string;
  readonly content: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
  /** It is worth no turn of its own: with none under way, it is read with whatever begins the next one. */
  readonly canWait?: boolean;
}

/** The same as the runtime takes it: an event, and whether it begins a turn when none is under way. */
export const asEvent = ({ canWait, ...event }: AgentNews) => [event, { whenIdle: canWait ? "defer" : "wake" }] as const;

/** The thread it has from the start. */
const firstOf = (id: string): string => `${id}-thread`;

/** Where its instance keeps which thread it is at. */
const AT = "thread";

/** Nothing was ever said in it: a turn moves its time on. */
const isUnused = ({ createdAt, updatedAt }: Pick<Conversation, "createdAt" | "updatedAt">): boolean => createdAt === updatedAt;

const isUnderWay = ({ status }: Pick<FoundryRun, "status">): boolean => status === "pending" || status === "running";

/** The app's agents without a project. Each is a Foundry instance in a workspace of its own, made the first time the daemon starts with it. */
export class StandingAgents {
  private readonly changes = new InTurn();
  /** The threads whose time is being moved on. */
  private readonly moving = new Set<Promise<unknown>>();
  private unsubscribe?: () => void;

  constructor(
    private readonly runtime: FoundryRuntime,
    private readonly agents: ReadonlyArray<StandingAgent>,
    private readonly log: (message: string) => void,
  ) {}

  /** Makes those that aren't there yet, with a thread each. */
  async prepare(): Promise<void> {
    for (const { route, id, name, settings } of this.agents) {
      const found = (await this.runtime.listAgentInstances(route)).some((instance) => instance.id === id);
      if (!found) await this.runtime.createAgent(route, { id, workspaceId: `standing-${id}`, name, context: { settings: mergeSettings({}, settings ?? {}) } });
      const threads = await this.runtime.listConversations(id);
      if (!threads.some((thread) => thread.id === firstOf(id))) await this.runtime.createConversation(id, { id: firstOf(id) });
    }
  }

  /**
   * Moves a thread's time on with the end of every turn. The runtime does so
   * for a message only, not for news or the clock, and by its time clients
   * tell that there is something new in a thread.
   */
  watch(): void {
    this.unsubscribe = this.runtime.observability.subscribe(({ type, data }: FoundryEvent) => {
      if (!(type in ENDINGS)) return;
      const { agentId, conversationId } = data as { agentId?: unknown; conversationId?: unknown };
      if (typeof agentId !== "string" || typeof conversationId !== "string" || !this.agents.some(({ id }) => id === agentId)) return;
      const moved = this.runtime
        .updateConversation(agentId, conversationId, {})
        .catch((error: unknown) => this.log(`The time of thread ${conversationId} stays as it was: ${String(error)}`))
        .finally(() => this.moving.delete(moved));
      this.moving.add(moved);
    });
  }

  /** Follows no more turns, and waits for what it was writing. */
  async stop(): Promise<void> {
    this.unsubscribe?.();
    await Promise.all(this.moving);
  }

  async list(): Promise<StandingState[]> {
    return Promise.all(this.agents.map((agent) => this.stateOf(agent)));
  }

  async get(id: string): Promise<StandingState> {
    return this.stateOf(this.known(id));
  }

  /** The agent whose thread this is, if it is one's. */
  async withThread(threadId: string): Promise<Pick<StandingAgent, "id"> | undefined> {
    for (const agent of this.agents) if (await this.has(agent, threadId)) return agent;
    return undefined;
  }

  /** Goes to one of its threads, or to a new one: that is an empty one it has already, if there is one. */
  async open(id: string, threadId?: string): Promise<StandingState> {
    const agent = this.known(id);
    return this.changes.run(id, async () => {
      const at = threadId === undefined ? await this.unused(agent) : await this.owned(agent, threadId);
      const { context } = await this.instanceOf(agent);
      await this.runtime.configureAgent(id, { context: { ...context, [AT]: at } });
      return this.stateOf(agent);
    });
  }

  /** Changes its name and settings, one change after another. `change` is given what it is now. */
  async configure(id: string, change: (current: StandingState) => StandingChange): Promise<StandingState> {
    const agent = this.known(id);
    return this.changes.run(id, async () => {
      const [instance, current] = await Promise.all([this.instanceOf(agent), this.stateOf(agent)]);
      const { name, settings } = change(current);
      await this.runtime.configureAgent(id, {
        ...(name === undefined ? {} : { name }),
        ...(settings === undefined ? {} : { context: { ...instance.context, settings: mergeSettings(current.settings, settings) } }),
      });
      return this.stateOf(agent);
    });
  }

  /** Tells it something, in the thread it is at unless it belongs to another. News with an id it has had before is no news. */
  async tell(id: string, news: AgentNews, threadId?: string): Promise<void> {
    const agent = this.known(id);
    const conversationId = threadId === undefined ? (await this.stateOf(agent)).threadId : await this.owned(agent, threadId);
    await this.runtime.emitEvent({ agentId: id, conversationId }, ...asEvent(news));
  }

  /** A new thread of its, which it doesn't go to. */
  async begin(id: string): Promise<string> {
    return (await this.runtime.createConversation(this.known(id).id)).id;
  }

  private async has({ id }: StandingAgent, threadId: string): Promise<boolean> {
    return (await this.runtime.listConversations(id)).some((thread) => thread.id === threadId);
  }

  private async owned(agent: StandingAgent, threadId: string): Promise<string> {
    if (!(await this.has(agent, threadId))) throw new NotFoundError(`The standing agent ${agent.id} has no thread ${threadId}.`);
    return threadId;
  }

  private async unused({ id }: StandingAgent): Promise<string> {
    const found = (await this.runtime.listConversations(id)).find(isUnused);
    return (found ?? (await this.runtime.createConversation(id))).id;
  }

  private known(id: string): StandingAgent {
    const agent = this.agents.find((one) => one.id === id);
    if (!agent) throw new NotFoundError(`No standing agent ${id}.`);
    return agent;
  }

  private async instanceOf({ route, id }: StandingAgent): Promise<AgentInstance> {
    const instance = (await this.runtime.listAgentInstances(route)).find((one) => one.id === id);
    if (!instance) throw new NotFoundError(`The standing agent ${id} is gone.`);
    return instance;
  }

  private async stateOf(agent: StandingAgent): Promise<StandingState> {
    const [instance, conversations, runs] = await Promise.all([this.instanceOf(agent), this.runtime.listConversations(agent.id), this.runtime.listRuns(agent.route)]);
    const working = new Set(runs.filter((run) => run.agentId === agent.id && isUnderWay(run)).map(({ conversationId }) => conversationId));
    const threads = conversations
      .map(({ id, title, createdAt, updatedAt }) => ({ id, ...(title ? { title } : {}), createdAt, updatedAt, running: working.has(id) }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const at = threads.find(({ id }) => id === instance.context[AT]);
    return {
      id: agent.id,
      route: agent.route,
      name: instance.name ?? agent.name,
      workspaceId: instance.workspaceId,
      threadId: at?.id ?? firstOf(agent.id),
      threads,
      settings: settingsOf(instance.context),
      running: working.size > 0,
    };
  }
}
