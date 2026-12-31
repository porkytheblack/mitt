import { createHash, randomUUID } from "node:crypto";
import { getToolJsonSchema, type ContentPart, type Message, type Tool, type ToolCall, type ToolResult } from "glove-core";
import { CHATGPT } from "../providers.js";

/*
 * A conversation as OpenAI's Responses API takes it: a list of items, where a
 * reply is several of them. OpenAI keeps none of it for Mitt (`store: false`),
 * so each request has all. The items of a reply are kept with its message as
 * they came, for among them is what the model thought, which only OpenAI can
 * read and the model goes on from. It reads only what it wrote for the same
 * account, so the message says whose it is.
 */

/** One item, in or out. */
export type Item = { readonly type: string } & Readonly<Record<string, unknown>>;

/** This route takes functions only in a group, and a call names both. */
const GROUP = "mitt";

/** The tools, as the one group they are given in. */
export const toolsAsked = (tools: ReadonlyArray<Tool<unknown>>): object[] =>
  tools.length === 0
    ? []
    : [
        {
          type: "namespace",
          name: GROUP,
          description: "The tools you work with.",
          // Their schemas come from anywhere, MCP servers too, and few fit what `strict` asks of one.
          tools: tools.map((tool) => ({ type: "function", name: tool.name, description: tool.description, strict: false, parameters: getToolJsonSchema(tool, { objectRoot: true }) })),
        },
      ];

/** The longest id of a call that it takes. Those of other providers' models can be longer. */
const LONGEST_ID = 64;

/** The ids that calls go by in a request: their own, unless one is too long, or was used before, as some models do. */
class CallIds {
  private readonly times = new Map<string, number>();
  /** Calls whose result hasn't come by yet. */
  private readonly open = new Map<string, string>();

  call(id: string): string {
    const nth = (this.times.get(id) ?? 0) + 1;
    this.times.set(id, nth);
    const sent = nth === 1 && id.length <= LONGEST_ID ? id : createHash("sha256").update(`${id} ${nth}`).digest("hex");
    this.open.set(id, sent);
    return sent;
  }

  /** The call that a result is of; undefined when there is none, or it has one already. */
  result(id: string): string | undefined {
    const sent = this.open.get(id);
    this.open.delete(id);
    return sent;
  }
}

/** The items that came with a message, without what was thought on another account than `account`. */
function itemsKept({ provider_options: options }: Message, account: string | undefined): ReadonlyArray<Item> | undefined {
  const { items, account: whose } = options?.[CHATGPT] ?? {};
  if (!Array.isArray(items)) return undefined;
  return account !== undefined && whose === account ? (items as Item[]) : (items as Item[]).filter(({ type }) => type !== "reasoning");
}

const isCall = ({ type }: Item): boolean => type === "function_call";

const resultItem = (call_id: unknown, output: string): Item => ({ type: "function_call_output", call_id, output });

/** A reply's items: those that came, while the message still has the same calls. */
function replyItems(message: Message, ids: CallIds, account: string | undefined): ReadonlyArray<Item> {
  const calls = (message.tool_calls ?? []).map((call) => ({ ...call, id: ids.call(call.id ?? randomUUID()) }));
  const kept = itemsKept(message, account);
  const keptIds = kept?.filter(isCall).map((item) => item.call_id);
  if (kept && keptIds!.length === calls.length && calls.every(({ id }, at) => keptIds![at] === id)) return kept;
  return [
    ...(message.text ? [{ type: "message", role: "assistant", content: [{ type: "output_text", text: message.text }] }] : []),
    ...calls.map(({ id, tool_name, input_args }) => ({
      type: "function_call",
      call_id: id,
      namespace: GROUP,
      name: tool_name,
      arguments: typeof input_args === "string" ? input_args : JSON.stringify(input_args ?? {}),
    })),
  ];
}

function partsOf(parts: ReadonlyArray<ContentPart>): object[] {
  return parts.flatMap((part): object[] => {
    const { source, text } = part;
    if (part.type === "text") return text ? [{ type: "input_text", text }] : [];
    if (part.type === "image" && source) return [{ type: "input_image", detail: "auto", image_url: source.type === "url" ? source.url : `data:${source.media_type};base64,${source.data}` }];
    return [{ type: "input_text", text: `[A ${part.type} that you can't see: ${source?.media_type ?? "of an unknown kind"}]` }];
  });
}

function resultText({ result: { data, status, message } }: ToolResult): string {
  const text = typeof data === "string" ? data : (JSON.stringify(data) ?? "");
  return status === "error" ? `Error: ${message ?? "Unknown error"}\n${data ? text : ""}`.trim() : text;
}

/**
 * The whole conversation, with what was thought on this account; without one, with no thoughts at all. Every call in it
 * has one result, as it must: a turn that was cut off can lack one.
 */
export function inputOf(messages: ReadonlyArray<Message>, account: string | undefined): Item[] {
  const ids = new CallIds();
  const items = messages.flatMap((message): ReadonlyArray<Item> => {
    if (message.sender === "agent") return replyItems(message, ids, account);
    if (message.tool_results?.length) {
      return message.tool_results.flatMap((result) => {
        const id = result.call_id === undefined ? undefined : ids.result(result.call_id);
        return id === undefined ? [] : [resultItem(id, resultText(result))];
      });
    }
    const content = message.content?.length ? partsOf(message.content) : message.text ? [{ type: "input_text", text: message.text }] : [];
    return content.length ? [{ type: "message", role: "user", content }] : [];
  });
  const answered = new Set(items.filter(({ type }) => type === "function_call_output").map(({ call_id }) => call_id));
  return items.flatMap((item) => (isCall(item) && !answered.has(item.call_id) ? [item, resultItem(item.call_id, "There is no result: the call was cut off.")] : [item]));
}

/** What of an item goes back in later requests: OpenAI's own Codex sends just this much. */
function toKeep(item: Item): Item {
  const { type, id, summary, encrypted_content, role, content, phase, call_id, namespace, name, arguments: args } = item;
  if (type === "reasoning") return { type, id, summary: summary ?? [], encrypted_content };
  if (type === "message") return { type, role, content, ...(phase ? { phase } : {}) };
  if (isCall(item)) return { type, call_id, ...(namespace ? { namespace } : {}), name, arguments: args };
  return item;
}

const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    // Glove refuses it against the tool's schema, and tells the model.
    return text;
  }
};

/** A reply as Mitt keeps it, from its items, the text that was shown of it, and the account it came on. */
export function replyOf(items: ReadonlyArray<Item>, text: string, account: string | undefined): Message {
  // One that was cut off isn't what the model meant to call.
  const whole = items.filter((item) => !isCall(item) || item.status !== "incomplete");
  const calls = whole.filter(isCall).map((item): ToolCall => ({ tool_name: String(item.name), input_args: parsed(String(item.arguments || "{}")), id: String(item.call_id) }));
  return {
    sender: "agent",
    text,
    ...(calls.length ? { tool_calls: calls } : {}),
    ...(whole.length ? { provider_options: { [CHATGPT]: { items: whole.map(toKeep), ...(account ? { account } : {}) } } } : {}),
  };
}
