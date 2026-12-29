import type { AgentInstance, FoundryRuntime } from "glove-foundry";
import { NotFoundError } from "./errors.js";
import { InTurn } from "./in-turn.js";
import { mergeSettings, settingsOf, type Settings } from "./settings.js";

/** An agent of the app that belongs to no project: there is one of it, with one thread that goes on for as long as the daemon's data does. */
export interface StandingAgent {
  /** The definition it is an instance of, such as "assistant". */
  readonly route: string;
  /** Names it for clients, and its thread. It stays the same: under another one it is another agent, with nothing said yet. */
  readonly id: string;
  /** What it is called until someone calls it something else. */
  readonly name: string;
  /** What its settings begin as. */
  readonly settings?: Settings;
}

/** A standing agent as clients see it. */
export interface StandingState {
  readonly id: string;
  readonly route: string;
  readonly name: string;
  /** The Foundry workspace it is in, by itself. */
  readonly workspaceId: string;
  readonly threadId: string;
  /** What clients keep on it for the app to read. */
  readonly settings: Settings;
  /** A run of it is queued, working, or waiting on the person. */
  readonly running: boolean;
}

export interface StandingChange {
  readonly name?: string;
  /** Merged into its settings; `null` removes a key. */
  readonly settings?: Settings;
}

/** Something a standing agent is told: it joins the turn under way, or starts one. */
export interface StandingNews {
  readonly id: string;
  /** Where it comes from, by which the app knows how to put it to the agent. */
  readonly source: string;
  readonly content: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

const threadOf = (id: string): string => `${id}-thread`;

/** The app's agents without a project. Each is a Foundry instance in a workspace of its own, made the first time the daemon starts with it. */
export class StandingAgents {
  private readonly changes = new InTurn();

  constructor(
    private readonly runtime: FoundryRuntime,
    private readonly agents: ReadonlyArray<StandingAgent>,
  ) {}

  /** Makes those that aren't there yet, with their threads. */
  async prepare(): Promise<void> {
    for (const { route, id, name, settings } of this.agents) {
      const found = (await this.runtime.listAgentInstances(route)).some((instance) => instance.id === id);
      if (!found) await this.runtime.createAgent(route, { id, workspaceId: `standing-${id}`, name, context: { settings: mergeSettings({}, settings ?? {}) } });
      const threads = await this.runtime.listConversations(id);
      if (!threads.some((thread) => thread.id === threadOf(id))) await this.runtime.createConversation(id, { id: threadOf(id) });
    }
  }

  async list(): Promise<StandingState[]> {
    return Promise.all(this.agents.map((agent) => this.stateOf(agent)));
  }

  async get(id: string): Promise<StandingState> {
    return this.stateOf(this.known(id));
  }

  /** The agent whose thread this is, if it is one's. */
  withThread(threadId: string): Pick<StandingAgent, "id"> | undefined {
    return this.agents.find(({ id }) => threadOf(id) === threadId);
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

  /** Tells it something. News with an id it has had before is no news. */
  async tell(id: string, news: StandingNews): Promise<void> {
    await this.runtime.emitEvent({ agentId: this.known(id).id, conversationId: threadOf(id) }, news, { whenIdle: "wake" });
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
    const [instance, runs] = await Promise.all([this.instanceOf(agent), this.runtime.listRuns(agent.route)]);
    return {
      id: agent.id,
      route: agent.route,
      name: instance.name ?? agent.name,
      workspaceId: instance.workspaceId,
      threadId: threadOf(agent.id),
      settings: settingsOf(instance.context),
      running: runs.some(({ agentId, status }) => agentId === agent.id && (status === "pending" || status === "running")),
    };
  }
}
