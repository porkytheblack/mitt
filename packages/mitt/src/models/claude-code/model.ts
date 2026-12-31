import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { MemoryStore, markRetriedByTransport, type Message, type ModelAdapter, type ModelPromptResult, type NotifySubscribersFunction, type PromptRequest, type StoreAdapter } from "glove-core";
import { ClaudeAgentAdapter, type ClaudeAgentAdapterOptions, type ClaudeAgentSessionStore } from "glove-claude-agent";
import type { MittConfig, Thinking } from "../../project/config.js";
import { tokensToRead } from "../long-history.js";
import type { Patience } from "../patience.js";
import { wholeTurn } from "../whole-turns.js";
import { CLAUDE_CODE_HELP, claudeCodeEnv, findClaudeCode } from "./here.js";

/** The most steps in one turn. What ends one that goes nowhere is the run's time limit, and the person. */
const MOST_STEPS = 1_000;

/** Which of Claude Code's models answers, and how hard it thinks. */
export interface ClaudeCodeChoice {
  /** By Claude Code's own name for it, such as `sonnet`; `default` leaves it to Claude Code. */
  readonly model: string;
  readonly thinking?: Thinking | undefined;
}

export interface ClaudeCodeTurns extends ClaudeCodeChoice {
  /** The folder on this computer that Claude is told it works in. */
  readonly cwd: string;
  /** Which of Claude Code's sessions the conversation goes on in. Without it, that is known for as long as the model is there. */
  readonly session?: ClaudeAgentSessionStore | undefined;
  readonly patience: Patience;
}

function optionsFor(program: string, cwd: string, { model, thinking }: ClaudeCodeChoice): ClaudeAgentAdapterOptions {
  const effort = thinking && thinking !== "auto" && thinking !== "off" ? { effort: thinking } : {};
  return {
    ...(model === "default" ? {} : { model }),
    cwd,
    env: claudeCodeEnv(),
    maxTurns: MOST_STEPS,
    sdk: { pathToClaudeCodeExecutable: program, ...effort },
  };
}

async function programOf(config: MittConfig): Promise<string> {
  const found = await findClaudeCode(config);
  if (!found) throw new Error(CLAUDE_CODE_HELP.missing);
  return found;
}

type Attached = Parameters<ClaudeAgentAdapter["attach"]>[0];

/**
 * An agent's model that runs in Claude Code, with a whole turn to each
 * request: Claude Code goes from step to step itself, and has Mitt's tools
 * run by the agent it is attached to. It belongs to one agent and its
 * conversation (see `useProgram`).
 */
export class ClaudeCodeModel extends ClaudeAgentAdapter {
  private store: StoreAdapter | undefined;
  private letGo: () => void = () => undefined;

  private constructor(private readonly program: string, private readonly turns: ClaudeCodeTurns) {
    super({ ...optionsFor(program, turns.cwd, turns), ...(turns.session ? { session: turns.session } : {}) });
  }

  static async open(config: MittConfig, turns: ClaudeCodeTurns): Promise<ClaudeCodeModel> {
    await mkdir(turns.cwd, { recursive: true });
    return new ClaudeCodeModel(await programOf(config), turns);
  }

  /** The same for another agent, which has a conversation of its own. */
  another(): ClaudeCodeModel {
    return new ClaudeCodeModel(this.program, { ...this.turns, session: undefined });
  }

  override attach(agent: Attached): this {
    this.store = agent.store;
    offerEvents(agent);
    this.letGo();
    // Added first, so it comes before the look at whether the conversation has to be summarised.
    this.letGo = agent.addTurnPreparer(() => this.weigh(agent.store));
    return super.attach(agent);
  }

  /**
   * Without a session to go on in, Claude reads the whole transcript, and how
   * full the last session was says nothing of that. Counted here, a
   * transcript that is too long is summarised before the turn.
   */
  private async weigh(store: StoreAdapter): Promise<void> {
    if (await this.turns.session?.get()) return;
    const tokens = tokensToRead(await store.getMessages());
    if (tokens > ((await store.getContextTokens?.()) ?? 0)) await store.setContextTokens?.(tokens);
  }

  /** One turn, however often it is cut off (see `wholeTurn`). */
  override async prompt(request: PromptRequest, notify: NotifySubscribersFunction, signal?: AbortSignal): Promise<ModelPromptResult> {
    const { name, store, turns: { patience, session } } = this;
    const { reply, shortened } = await wholeTurn({ name, store, patience, attempt: super.prompt.bind(this), understood, isTooLong }, request, notify, signal);
    // The session knows a shorter conversation than there is. Without it, the next turn begins with a summary.
    if (shortened) await session?.set(undefined);
    return reply;
  }
}

const isTooLong = (error: unknown): boolean => error instanceof Error && /prompt is too long/i.test(error.message);

/**
 * What is sent while a turn runs waits in the agent's queue, which Glove reads
 * between the steps of its own loop. Claude Code has a loop of its own, and
 * the adapter asks for it after each call. A glove-core that has `takeEvents`
 * keeps its own.
 */
function offerEvents(agent: Attached): void {
  const queued = agent as { takeEvents?: () => Promise<Message | null>; drainEvents?: (phase: "loop") => Promise<Message[]> };
  if (!queued.drainEvents) return;
  queued.takeEvents ??= async () => (await queued.drainEvents!("loop"))[0] ?? null;
}

/** One question to a model with no agent around it, such as whether a call is safe. It leaves no session behind. */
export class ClaudeCodeAnswer implements ModelAdapter {
  readonly name: string;
  private systemPrompt = "";

  constructor(private readonly config: MittConfig, private readonly choice: ClaudeCodeChoice) {
    this.name = `claude-code:${choice.model}`;
  }

  setSystemPrompt(systemPrompt: string): void {
    this.systemPrompt = systemPrompt;
  }

  async prompt(request: PromptRequest, notify: NotifySubscribersFunction, signal?: AbortSignal): Promise<ModelPromptResult> {
    const adapter = new ClaudeAgentAdapter(optionsFor(await programOf(this.config), tmpdir(), this.choice)).attach(nobody());
    adapter.setSystemPrompt(this.systemPrompt);
    // The adapter answers what is asked for a summary on the side: with no tools, and no session to keep.
    const messages = request.messages.map((message) => ({ ...message, is_compaction_request: true }));
    try {
      return await adapter.prompt({ ...request, messages }, notify, signal);
    } catch (error) {
      throw understood(error);
    }
  }
}

/** What stands in for an agent where there is none. */
const nobody = (): Attached => ({
  store: new MemoryStore("question"),
  addTurnPreparer: () => () => undefined,
  compactIfFull: async () => undefined,
  getRuntimeContext: async () => [],
  runToolCall: async () => ({ status: "error", data: null, message: "There are no tools here." }),
}) as unknown as Attached;

/**
 * Claude Code says what went wrong in a sentence. This gives it the shape a
 * provider's own error has, which tells whether waiting helps (see
 * trouble.ts). It stays marked as tried again, for Claude Code did that.
 */
export function understood(error: unknown): unknown {
  if (!(error instanceof Error) || error.name === "AbortError") return error;
  const { message } = error;
  if (/\/login\b|^Failed to authenticate/i.test(message)) return markRetriedByTransport(new Error(CLAUDE_CODE_HELP["signed-out"], { cause: error }));
  if (!message.startsWith("API Error")) return error;
  const status = /^API Error: (?:Request rejected \()?(\d{3})\b/.exec(message)?.[1];
  const code = /\((E[A-Z_]+)\)/.exec(message)?.[1] ?? (/connection|timed? ?out/i.test(message) ? "ECONNRESET" : undefined);
  return markRetriedByTransport(Object.assign(new Error(message, { cause: error }), status ? { status: Number(status) } : code ? { code } : {}));
}
