import { createHash } from "node:crypto";
import type { ModelAdapter, ModelPromptResult, NotifySubscribersFunction, PromptRequest } from "glove-core";
import type { Thinking } from "../../project/config.js";
import { CHATGPT } from "../providers.js";
import { activeAccount } from "./accounts.js";
import { askOpenAi, ChatGptError, refusalOf } from "./api.js";
import { inputOf, replyOf, toolsAsked, type Item } from "./conversation.js";
import { eventsIn } from "./events.js";

/** OpenAI can't read what the model thought before, as when it changed how it keeps that. */
const UNREADABLE = "invalid_encrypted_content";

export interface ChatGptOptions {
  readonly model: string;
  readonly thinking?: Thinking | undefined;
  /** Requests of one conversation are sent to the machine that read its beginning before. */
  readonly conversation?: string | undefined;
}

/** What a request came to. */
interface Usage {
  readonly input_tokens?: number;
  readonly output_tokens?: number;
  readonly input_tokens_details?: { readonly cached_tokens?: number };
}

/** An answer, as far as it has come. */
interface Event {
  readonly type?: string;
  readonly delta?: string;
  readonly item_id?: string;
  readonly item?: Item;
  readonly error?: unknown;
  readonly response?: { readonly usage?: Usage | null; readonly error?: unknown; readonly incomplete_details?: { readonly reason?: string } | null };
}

/** OpenAI's models on the plan the person has at ChatGPT, asked as OpenAI has it for apps on the person's own computer: see openai.ts. */
export class ChatGptModel implements ModelAdapter {
  readonly name: string;
  private instructions = "";

  constructor(private readonly options: ChatGptOptions) {
    this.name = `${CHATGPT}:${options.model}`;
  }

  setSystemPrompt(systemPrompt: string): void {
    this.instructions = systemPrompt;
  }

  async prompt({ messages, tools = [] }: PromptRequest, notify: NotifySubscribersFunction, signal?: AbortSignal): Promise<ModelPromptResult> {
    const { model, thinking, conversation } = this.options;
    const asked = toolsAsked(tools);
    const account = await activeAccount();
    // It refuses much that the API takes otherwise, a limit to the answer among it.
    const ask = (thoughtsOf: string | undefined) =>
      askOpenAi("/responses", {
        signal,
        body: {
          model,
          ...(this.instructions ? { instructions: this.instructions } : {}),
          input: inputOf(messages, thoughtsOf),
          ...(asked.length ? { tools: asked } : {}),
          ...(thinking && thinking !== "auto" && thinking !== "off" ? { reasoning: { effort: thinking } } : {}),
          ...(conversation ? { prompt_cache_key: createHash("sha256").update(conversation).digest("hex") } : {}),
          include: ["reasoning.encrypted_content"],
          store: false,
          stream: true,
        },
      });
    const answer = await ask(account).catch((error: unknown) => {
      if (!(error instanceof ChatGptError) || error.code !== UNREADABLE) throw error;
      // Without its thoughts it can go on. With them, no turn of this session would ever work again.
      return ask(undefined);
    });
    const { items, text, stopped, usage } = await hear(answer, notify);
    const message = replyOf(items, text, account);
    for (const { id, tool_name: name, input_args: input } of message.tool_calls ?? []) await notify("tool_use", { id: id!, name, input });
    const stop_reason = stopped ?? (message.tool_calls ? "tool_calls" : "stop");
    const cached = usage?.input_tokens_details?.cached_tokens;
    const cache = cached === undefined ? {} : { cache_read_input_tokens: cached };
    await notify("model_response_complete", { text, ...(message.tool_calls ? { tool_calls: message.tool_calls } : {}), stop_reason, ...cache });
    return { messages: [message], tokens_in: usage?.input_tokens ?? 0, tokens_out: usage?.output_tokens ?? 0, stop_reason, ...cache };
  }
}

interface Heard {
  readonly items: ReadonlyArray<Item>;
  /** What was said, as it was passed on. */
  readonly text: string;
  /** Why it is less than a whole answer. */
  readonly stopped?: string;
  readonly usage?: Usage | null | undefined;
}

/** Follows an answer to its end, and passes on what is said in it. One without an end is none. */
async function hear(answer: Response, notify: NotifySubscribersFunction): Promise<Heard> {
  const items: Item[] = [];
  let text = "";
  /** The message that was said last. A reply can have several, such as what is said on the way and at the end. */
  let saying: string | undefined;
  const say = async (id: string | undefined, words: string) => {
    if (!words) return;
    const said = text && id !== saying ? `\n\n${words}` : words;
    saying = id;
    text += said;
    await notify("text_delta", { text: said });
  };
  for await (const data of eventsIn(answer)) {
    const { type, delta, item_id, item, error, response } = data as Event;
    switch (type) {
      case "response.output_text.delta":
      case "response.refusal.delta":
        await say(item_id, delta ?? "");
        break;
      case "response.output_item.done":
        if (item) items.push(item);
        break;
      case "response.completed":
        return { items, text, usage: response?.usage };
      case "response.incomplete":
        return { items, text, stopped: response?.incomplete_details?.reason ?? "incomplete", usage: response?.usage };
      case "response.failed":
        throw refusalOf(response?.error);
      case "error":
        // Its code is in it, or in an object of its own.
        throw refusalOf(error ?? data);
    }
  }
  throw new ChatGptError("ChatGPT's answer broke off before its end.", "ECONNRESET");
}
