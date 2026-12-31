import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { MemoryStore, markRetriedByTransport, type IGloveRunnable, type Message, type ModelAdapter, type ModelPromptResult, type NotifySubscribersFunction, type PromptRequest, type StoreAdapter } from "glove-core";
import { ClaudeAgentAdapter, type ClaudeAgentAdapterOptions, type ClaudeAgentSessionStore } from "glove-claude-agent";
import type { MittConfig, Thinking } from "../../project/config.js";
import { PatientModel, type Patience } from "../patience.js";
import { CLAUDE_CODE_HELP, claudeCodeEnv, findClaudeCode } from "./here.js";
import { isTooLong, shorterThan, tokensToRead, withShortTexts } from "./long-history.js";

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
 * conversation (see `useClaudeCode`).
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

  /**
   * One turn, however often it is cut off: the steps it took are in the
   * agent's store, and the next try goes on from there. What Claude Code
   * finds too long is sent again with the tools' long texts cut.
   */
  override async prompt(request: PromptRequest, notify: NotifySubscribersFunction, signal?: AbortSignal): Promise<ModelPromptResult> {
    const { store, turns } = this;
    const { patience } = turns;
    const messagesNow = async () => (await store?.getMessages()) ?? [];
    const before = (await messagesNow()).length;
    // What it wrote since its last step, which is in no store yet.
    let unsaved = "";
    let cuts = 0;
    let why: unknown;
    let most: number | undefined;
    const hear: NotifySubscribersFunction = (type, data) => {
      if (type === "text_delta") unsaved += (data as { text?: string }).text ?? "";
      else if (type === "tool_use") unsaved = "";
      return notify(type, data);
    };
    const turn: ModelAdapter = {
      name: this.name,
      setSystemPrompt: () => undefined,
      prompt: async (_request, heard) => {
        // Offline, Claude Code tries for minutes and says nothing: it isn't begun.
        if (!(await patience.here.isConnected())) throw Object.assign(new Error("this computer is offline"), { code: "ENETDOWN" });
        for (;;) {
          if (unsaved) await notify("model_request_retry", writtenAgain(++cuts, unsaved, why));
          unsaved = "";
          const messages = [...request.messages, ...(await messagesNow()).slice(before)];
          try {
            const reply = await super.prompt({ ...request, messages: most ? withShortTexts(messages, most) : messages }, heard, signal);
            // The session knows a shorter conversation than there is. Without it, the next turn begins with a summary.
            if (most) await turns.session?.set(undefined);
            return reply;
          } catch (error) {
            why = understood(error);
            const shorter = isTooLong(error) ? shorterThan(most) : undefined;
            if (!shorter) throw why;
            most = shorter;
          }
        }
      },
    };
    return new PatientModel(turn, patience, { wholeTurns: true }).prompt(request, hear, signal);
  }
}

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

/** What takes back words that were on their way when a turn was cut off, for they come again. */
const writtenAgain = (attempt: number, text: string, why: unknown) => ({
  // A turn is one request: named, it would take back every word of the turn.
  request_id: "",
  attempt,
  max_retries: attempt,
  delay_ms: 0,
  error: why instanceof Error ? why.message : String(why),
  discarded_text: text,
  discarded_tool_calls: [],
});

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

/** Gives an agent whose model runs in Claude Code to that model, which has the agent run its tools. Any other agent is left as it is. */
export function useClaudeCode(agent: IGloveRunnable): void {
  if (agent.model instanceof ClaudeCodeModel) agent.model.attach(agent);
}

/** A subagent takes its parent's model, which in Claude Code is in the middle of the parent's turn: it gets another of the same. */
export function inItsOwnClaudeCode<Context, Made extends IGloveRunnable, Subagent extends { factory(context: Context): Made | Promise<Made> }>(
  subagent: Subagent & { factory(context: Context): Made | Promise<Made> },
): Subagent {
  return {
    ...subagent,
    async factory(context: Context) {
      const agent = await subagent.factory(context);
      if (agent.model instanceof ClaudeCodeModel) {
        agent.setModel(agent.model.another());
        useClaudeCode(agent);
      }
      return agent;
    },
  };
}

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
