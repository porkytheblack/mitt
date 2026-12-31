import { tmpdir } from "node:os";
import type { Message, Tool } from "glove-core";
import type { Thinking } from "../../project/config.js";
import { AppServer, OutdatedCodex } from "./app-server.js";
import { historyItems, toolInCodex, type Returned } from "./history.js";

/** The most tokens of a tool's result that Codex passes on. It would cut them at a tenth of this, and Mitt's tools keep to limits of their own. */
const MOST_OF_A_RESULT = 125_000;

/** Which of Codex's models answers, and how hard it thinks. */
export interface CodexChoice {
  /** By Codex's own name for it, such as `gpt-5.5`; `default` leaves it to Codex. */
  readonly model: string;
  readonly thinking?: Thinking | undefined;
}

export interface Asked {
  /** The `codex` that is asked. */
  readonly program: string;
  readonly choice: CodexChoice;
  readonly systemPrompt: string;
  readonly messages: ReadonlyArray<Message>;
  readonly tools: ReadonlyArray<Tool<unknown>>;
}

/** What a tool of Mitt's answers Codex with. */
export interface ToolAnswer {
  readonly contentItems: ReadonlyArray<Returned>;
  readonly success: boolean;
}

/** Whoever takes what comes of a turn: one thing at a time, in the order Codex said it. */
export interface Listening {
  /** Words of a reply, as they come. */
  words?(delta: string): Promise<void>;
  /** A reply that is whole. A turn can have several, between its tools. */
  wrote?(text: string): Promise<void>;
  /** The connection to the model broke off, and Codex asks again: this much of the reply comes anew. */
  again?(text: string, why: string): Promise<void>;
  call?(tool: string, input: unknown): Promise<ToolAnswer>;
}

/** What Codex says of an error: a name for it, one with the provider's answer in it, or nothing. */
type ErrorInfo = string | Readonly<Record<string, { readonly httpStatusCode?: number | null } | undefined>> | null;

interface TurnError {
  readonly message: string;
  readonly codexErrorInfo?: ErrorInfo;
}

/** A turn that Codex gave up. */
export class CodexTrouble extends Error {
  readonly info: ErrorInfo;

  constructor({ message, codexErrorInfo }: TurnError) {
    super(message);
    this.info = codexErrorInfo ?? null;
  }
}

interface Tokens {
  readonly inputTokens: number;
  readonly cachedInputTokens: number;
  readonly cacheWriteInputTokens?: number;
  readonly outputTokens: number;
}

/** What a turn took of the model. */
export interface TurnTokens {
  /** Over all its requests, with what came from a cache counted in what was read. */
  readonly spent: Tokens;
  /** The most that one request and its answer came to: how long the conversation is, though Codex may have condensed it since. */
  readonly held: number;
}

const NONE: TurnTokens = { spent: { inputTokens: 0, cachedInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 0 }, held: 0 };

/** What of Codex's messages is read here. */
interface Told {
  readonly itemId?: string;
  readonly delta?: string;
  readonly item?: { readonly type: string; readonly text?: string };
  readonly tokenUsage?: { readonly total: Tokens; readonly last: Tokens };
  readonly error?: TurnError;
  readonly willRetry?: boolean;
  readonly turn?: { readonly status: string; readonly error?: TurnError | null };
}

/**
 * One turn, in a Codex of its own on a thread that is gone after it: Codex
 * goes from step to step, and asks for Mitt's tools as it goes. It has no
 * others, and nothing of the person's own setup but the sign-in and the
 * model: no instructions, hooks, skills or MCP servers. Those are for the
 * Codex they work with themselves.
 */
export class CodexTurn {
  private taken = NONE;
  /** What came of the reply that is being written. */
  private writing = "";
  private line: Promise<unknown> = Promise.resolve();
  private gone = false;
  private done!: () => void;
  private fail!: (error: unknown) => void;
  private readonly over = new Promise<void>((resolve, reject) => {
    this.done = resolve;
    this.fail = reject;
  });
  private readonly ending = new AbortController();

  constructor(private readonly asked: Asked, private readonly listening: Listening) {
    this.over.catch(() => undefined);
  }

  /** What it took so far, or did. */
  get tokens(): TurnTokens {
    return this.taken;
  }

  /** Ends it where it is. */
  stop(): void {
    this.ending.abort();
  }

  /** Returns when the turn is through and everything of it was heard; throws what ended it before that. */
  async run(signal?: AbortSignal): Promise<void> {
    const { asked: { program, choice, systemPrompt, messages, tools }, ending } = this;
    const until = signal ? AbortSignal.any([signal, ending.signal]) : ending.signal;
    let server: AppServer | undefined;
    try {
      server = await AppServer.open(program, {
        hear: (method, params) => void this.next(() => this.hear(method, params as Told)),
        answer: (method, params) => this.answer(method, params),
        lost: (error) => {
          this.gone = true;
          void this.next(() => this.fail(error));
        },
      }, until);
      const { thread, isolatedDynamicTools } = await server.call<{ thread: { id: string }; isolatedDynamicTools?: boolean }>("thread/start", {
        cwd: tmpdir(),
        ...(choice.model === "default" ? {} : { model: choice.model }),
        baseInstructions: systemPrompt,
        developerInstructions: "",
        dynamicTools: tools.map(toolInCodex),
        // Mitt's tools alone, and nothing of Codex's own around them. It asks for the two after it.
        isolatedDynamicTools: true,
        ephemeral: true,
        environments: [],
        approvalPolicy: "never",
        sandbox: "read-only",
        // Mitt does the waiting for a network (see patience.ts): Codex would do it without a word, and without an end.
        config: { "features.unbounded_connection_retries": false, tool_output_token_limit: MOST_OF_A_RESULT },
      });
      if (!isolatedDynamicTools) throw new OutdatedCodex();
      const threadId = thread.id;
      await server.call("thread/inject_items", { threadId, items: historyItems(messages) });
      const effort = choice.thinking && choice.thinking !== "auto" && choice.thinking !== "off" ? { effort: choice.thinking } : {};
      await server.call("turn/start", { threadId, input: [], ...effort });
      await this.over;
    } finally {
      this.gone = true;
      // A tool that is running is waited for: what it did belongs in the conversation.
      await this.line;
      await server?.close();
    }
  }

  /** One thing after the other: a call can come in while the words before it are still being taken. */
  private next<Result>(work: () => Result | Promise<Result>): Promise<Result> {
    const doing = this.line.then(work);
    this.line = doing.catch(this.fail);
    return doing;
  }

  private async hear(method: string, { delta, item, tokenUsage, error, willRetry, turn }: Told): Promise<void> {
    const { listening } = this;
    if (method === "item/agentMessage/delta" && delta) {
      this.writing += delta;
      await listening.words?.(delta);
    } else if (method === "item/completed" && item?.type === "agentMessage") {
      this.writing = "";
      if (item.text?.trim()) await listening.wrote?.(item.text);
    } else if (method === "thread/tokenUsage/updated" && tokenUsage) {
      const { total, last } = tokenUsage;
      this.taken = { spent: total, held: Math.max(this.taken.held, last.inputTokens + last.outputTokens) };
    } else if (method === "error" && willRetry) {
      const text = this.writing;
      this.writing = "";
      if (text) await listening.again?.(text, error?.message ?? "the connection broke off");
    } else if (method === "turn/completed" && turn) {
      if (turn.status === "completed") this.done();
      else this.fail(new CodexTrouble(turn.error ?? { message: "Codex stopped before it was through." }));
    }
  }

  private async answer(method: string, params: unknown): Promise<ToolAnswer> {
    if (method !== "item/tool/call") throw new Error(`Mitt doesn't do ${method}.`);
    const { tool, arguments: input } = params as { tool: string; arguments: unknown };
    return this.next(async () => {
      // Nobody would hear of what it did, and the model that goes on from here asks for it again.
      if (this.gone || !this.listening.call) return { contentItems: [{ type: "inputText", text: "The turn is over: this call did not run." }], success: false };
      return this.listening.call(tool, input);
    });
  }
}
