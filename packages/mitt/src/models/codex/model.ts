import { randomUUID } from "node:crypto";
import {
  defaultToolCallIds,
  isTurnSuspended,
  issueToolCallUid,
  markRetriedByTransport,
  type IGloveRunnable,
  type Message,
  type ModelAdapter,
  type ModelPromptResult,
  type NotifySubscribersFunction,
  type PromptRequest,
  type Tool,
  type ToolCall,
  type ToolResult,
} from "glove-core";
import type { MittConfig } from "../../project/config.js";
import { tokensToRead } from "../long-history.js";
import type { Patience } from "../patience.js";
import { wholeTurn, writtenAgain } from "../whole-turns.js";
import { CODEX_HELP, codexProgram } from "./here.js";
import { nameInCodex, resultText, returned } from "./history.js";
import { CodexTrouble, CodexTurn, type CodexChoice, type Listening, type ToolAnswer, type TurnTokens } from "./turn.js";

export interface CodexTurns extends CodexChoice {
  readonly patience: Patience;
}

const nameOf = ({ model }: CodexChoice): string => `codex:${model}`;

function replyOf(text: string, { spent, held }: TurnTokens): ModelPromptResult {
  return {
    messages: [{ sender: "agent", text }],
    stop_reason: "end_turn",
    tokens_in: spent.inputTokens,
    tokens_out: spent.outputTokens,
    cache_read_input_tokens: spent.cachedInputTokens,
    cache_creation_input_tokens: spent.cacheWriteInputTokens ?? 0,
    // Glove adds `tokens_out` to this, which here is the whole turn's.
    prompt_tokens: Math.max(0, held - spent.outputTokens),
  };
}

/**
 * An agent's model that runs in Codex, with a whole turn to each request:
 * Codex goes from step to step itself, and has Mitt's tools run by the agent
 * it is attached to (see `useProgram`). Codex keeps nothing of it, so each
 * turn begins with the conversation as Mitt has it.
 */
export class CodexModel implements ModelAdapter {
  readonly name: string;
  private systemPrompt = "";
  private agent: IGloveRunnable | undefined;
  private letGo: () => void = () => undefined;

  private constructor(private readonly program: string, private readonly turns: CodexTurns) {
    this.name = nameOf(turns);
  }

  static async open(config: MittConfig, turns: CodexTurns): Promise<CodexModel> {
    return new CodexModel(await codexProgram(config), turns);
  }

  /** The same for another agent. */
  another(): CodexModel {
    return new CodexModel(this.program, this.turns);
  }

  attach(agent: IGloveRunnable): this {
    this.agent = agent;
    this.letGo();
    // Glove looks at how long a conversation is between its own steps, and here a turn is one step.
    this.letGo = agent.addTurnPreparer(async () => {
      if (agent.model === this) await agent.compactIfFull?.();
    });
    return this;
  }

  setSystemPrompt(systemPrompt: string): void {
    this.systemPrompt = systemPrompt;
  }

  /** One turn, however often it is cut off (see `wholeTurn`). */
  async prompt(request: PromptRequest, notify: NotifySubscribersFunction, signal?: AbortSignal): Promise<ModelPromptResult> {
    const { agent, name, turns: { patience } } = this;
    if (!agent) throw new Error("This Codex belongs to no agent yet.");
    const summing = request.messages.some((message) => message.is_compaction_request);
    const attempt = summing ? this.sumUp.bind(this) : this.turn.bind(this, agent);
    const { reply, shortened } = await wholeTurn({ name, store: agent.store, patience, attempt, understood, isTooLong }, request, notify, signal);
    // It read less than there is. Counted whole, the conversation is summarised before the next turn.
    return shortened && !summing ? { ...reply, prompt_tokens: Math.max(reply.prompt_tokens ?? 0, tokensToRead(await agent.store.getMessages())) } : reply;
  }

  private async turn(agent: IGloveRunnable, { messages, tools = [] }: PromptRequest, notify: NotifySubscribersFunction, signal?: AbortSignal): Promise<ModelPromptResult> {
    const steps = new Steps(agent, tools, notify, signal);
    const turn = new CodexTurn({ program: this.program, choice: this.turns, systemPrompt: this.systemPrompt, messages, tools }, steps);
    steps.stop = () => turn.stop();
    try {
      await turn.run(signal);
    } catch (error) {
      // The next turn reads all of this again, and Glove has to know how much that is.
      const { held } = turn.tokens;
      if (held > ((await agent.store.getContextTokens?.()) ?? 0)) await agent.store.setContextTokens?.(held);
      signal?.throwIfAborted();
      throw steps.suspended ?? error;
    }
    const text = steps.takeText();
    const reply = replyOf(text, turn.tokens);
    const { stop_reason, tokens_in, tokens_out, cache_read_input_tokens, cache_creation_input_tokens } = reply;
    await notify("model_response_complete", { text, stop_reason, tokens_in, tokens_out, cache_read_input_tokens, cache_creation_input_tokens });
    return reply;
  }

  /** Glove asks for a summary: nobody watches it being written, and it needs no tools. */
  private sumUp({ messages }: PromptRequest, _notify: NotifySubscribersFunction, signal?: AbortSignal): Promise<ModelPromptResult> {
    return ask(this.program, this.turns, this.systemPrompt, messages, signal);
  }
}

async function ask(program: string, choice: CodexChoice, systemPrompt: string, messages: ReadonlyArray<Message>, signal?: AbortSignal): Promise<ModelPromptResult> {
  const texts: string[] = [];
  const turn = new CodexTurn({ program, choice, systemPrompt, messages, tools: [] }, { wrote: async (text) => void texts.push(text) });
  try {
    await turn.run(signal);
  } catch (error) {
    signal?.throwIfAborted();
    throw error;
  }
  return replyOf(texts.join("\n\n"), turn.tokens);
}

/** What stands between two texts of one reply. */
const GAP = "\n\n";

/** The steps of one turn: each call and its result are in the agent's store before Codex hears of the result. */
class Steps implements Listening {
  /** Set when a call has to wait for a decision: the turn ends here, and Glove goes on with it later. */
  suspended: Error | undefined;
  stop: () => void = () => undefined;
  /** What Codex wrote since its last call: it is saved with the next, or is the reply. */
  private readonly texts: string[] = [];
  private begun = false;
  private attempts = 0;
  private context: Promise<Message[]>;
  private readonly tools: ReadonlyMap<string, Tool<unknown>>;

  constructor(private readonly agent: IGloveRunnable, tools: ReadonlyArray<Tool<unknown>>, private readonly notify: NotifySubscribersFunction, private readonly signal: AbortSignal | undefined) {
    this.tools = new Map(tools.map((tool) => [nameInCodex(tool.name), tool]));
    this.context = this.readContext();
    this.context.catch(() => undefined);
  }

  takeText(): string {
    return this.texts.splice(0).join(GAP);
  }

  async words(delta: string): Promise<void> {
    if (!this.begun && this.texts.length) await this.notify("text_delta", { text: GAP });
    this.begun = true;
    await this.notify("text_delta", { text: delta });
  }

  async wrote(text: string): Promise<void> {
    this.begun = false;
    this.texts.push(text);
  }

  async again(text: string, why: string): Promise<void> {
    this.begun = false;
    await this.notify("model_request_retry", writtenAgain(++this.attempts, this.texts.length ? GAP + text : text, new Error(why)));
  }

  async call(asked: string, input: unknown): Promise<ToolAnswer> {
    const { agent, signal } = this;
    const tool = this.tools.get(asked);
    const name = tool?.name ?? asked;
    const id = randomUUID();
    const call: ToolCall = { id, tool_name: name, input_args: input };
    const uid = (call.uid = await issueToolCallUid(agent.toolCallIds ?? defaultToolCallIds, call));
    await this.notify("tool_use", { id, uid, name, input });
    const started = Date.now();
    let result: ToolResult["result"];
    try {
      result = await agent.runToolCall!({ name, input, uid }, { signal, inTurn: true });
    } catch (error) {
      if (isTurnSuspended(error)) {
        this.suspended = error;
        await agent.store.appendMessages([{ sender: "agent", text: this.takeText(), tool_calls: [call] }]);
        this.stop();
        return { contentItems: [], success: false };
      }
      result = { status: signal?.aborted ? "aborted" : "error", data: null, message: error instanceof Error ? error.message : String(error) };
    }
    const deferred = result.status === "success" && tool?.deferred;
    await agent.store.appendMessages([
      { sender: "agent", text: this.takeText(), tool_calls: [call] },
      { sender: "user", text: "tool results", tool_results: [{ tool_name: name, call_id: id, call_uid: uid, result, duration_ms: Date.now() - started, ...(deferred ? { deferred } : {}) }] },
    ]);
    return { contentItems: [{ type: "inputText", text: resultText(result) }, ...returned(await this.changedContext())], success: result.status === "success" };
  }

  /** What the model is told at each step went out with the turn. When a tool changed it, it goes back with that tool's result. */
  private async changedContext(): Promise<Message[]> {
    const before = await this.context.catch(() => undefined);
    this.context = this.readContext();
    const now = await this.context;
    return JSON.stringify(now) === JSON.stringify(before) ? [] : now;
  }

  private readContext(): Promise<Message[]> {
    return this.agent.getRuntimeContext(this.signal, "iteration");
  }
}

/** One question to a model with no agent around it, such as whether a call is safe. */
export class CodexAnswer implements ModelAdapter {
  readonly name: string;
  private systemPrompt = "";

  constructor(private readonly config: MittConfig, private readonly choice: CodexChoice) {
    this.name = nameOf(choice);
  }

  setSystemPrompt(systemPrompt: string): void {
    this.systemPrompt = systemPrompt;
  }

  async prompt({ messages }: PromptRequest, _notify: NotifySubscribersFunction, signal?: AbortSignal): Promise<ModelPromptResult> {
    try {
      return await ask(await codexProgram(this.config), this.choice, this.systemPrompt, messages, signal);
    } catch (error) {
      throw understood(error);
    }
  }
}

const isTooLong = (error: unknown): boolean => error instanceof CodexTrouble && error.info === "contextWindowExceeded";

/** What Codex calls a provider's answer, as the provider gives it. */
const STATUS: Readonly<Record<string, number>> = { rateLimitExceeded: 429, serverOverloaded: 503, flexUnavailable: 503, policyCapacityUnavailable: 503, internalServerError: 500 };

/**
 * Codex names what went wrong. This gives it the shape a provider's own error
 * has, which tells whether waiting helps (see trouble.ts). It is marked as
 * tried again, for Codex did that.
 */
export function understood(error: unknown): unknown {
  if (!(error instanceof Error) || error.name === "AbortError") return error;
  if (!(error instanceof CodexTrouble)) return markRetriedByTransport(error);
  const { info, message } = error;
  // The provider's status, or null where there was no answer.
  const answered = typeof info === "object" && info ? Object.values(info)[0]?.httpStatusCode : undefined;
  const status = (typeof info === "string" ? STATUS[info] : undefined) ?? answered ?? undefined;
  if (info === "unauthorized" || status === 401) return markRetriedByTransport(new Error(CODEX_HELP["signed-out"], { cause: error }));
  const lost = answered === null || /^(stream disconnected|connection failed)/i.test(message);
  return markRetriedByTransport(Object.assign(new Error(plain(message), { cause: error }), status ? { status } : lost ? { code: "ECONNRESET" } : {}));
}

/** What OpenAI answered, where Codex passes it on as it came. */
function plain(message: string): string {
  try {
    const { error, detail } = JSON.parse(message) as { error?: { message?: string }; detail?: string };
    return error?.message ?? detail ?? message;
  } catch {
    return message;
  }
}
