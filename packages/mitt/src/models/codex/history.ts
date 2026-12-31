import { createHash } from "node:crypto";
import { getToolJsonSchema, toolResultAnswers, type ContentPart, type Message, type Tool, type ToolCall, type ToolResult } from "glove-core";

/*
 * A conversation of Mitt's as Codex takes it. Codex's own record of a
 * conversation can't go on with other tools than it began with, so it is
 * given the whole of it for each turn, as what a model of OpenAI's is sent.
 */

type Said =
  | { readonly type: "input_text" | "output_text"; readonly text: string }
  | { readonly type: "input_image"; readonly image_url: string };

export type HistoryItem =
  | { readonly type: "message"; readonly role: "user" | "assistant"; readonly content: ReadonlyArray<Said> }
  | { readonly type: "function_call"; readonly call_id: string; readonly name: string; readonly arguments: string }
  | { readonly type: "function_call_output"; readonly call_id: string; readonly output: string };

/** What a tool gives back. */
export type Returned = { readonly type: "inputText"; readonly text: string } | { readonly type: "inputImage"; readonly imageUrl: string };

const NO_RESULT = "Error: This call has no result. The turn ended before it did.";
const GO_ON = "Continue from where the conversation stopped.";

export function historyItems(messages: ReadonlyArray<Message>): HistoryItem[] {
  const items: HistoryItem[] = [];
  let open: Array<{ readonly call: ToolCall; readonly call_id: string }> = [];
  let calls = 0;
  const answer = (call_id: string, output: string) => items.push({ type: "function_call_output", call_id, output });
  const say = (role: "user" | "assistant", content: ReadonlyArray<Said>) => {
    if (content.length) items.push({ type: "message", role, content });
  };
  const leaveOpen = () => open.splice(0).forEach(({ call_id }) => answer(call_id, NO_RESULT));
  for (const message of messages) {
    if (message.tool_results?.length) {
      for (const result of message.tool_results) {
        const asked = open.find(({ call }) => toolResultAnswers(result, call));
        if (asked) answer(asked.call_id, resultText(result.result));
        // Its call was summarised away.
        else say("user", [{ type: "input_text", text: `[${result.tool_name} returned] ${resultText(result.result)}` }]);
        open = open.filter((one) => one !== asked);
      }
      continue;
    }
    leaveOpen();
    const parts = partsOf(message);
    if (message.sender === "user") say("user", parts.map((part) => ("text" in part ? { type: "input_text", text: part.text } : { type: "input_image", image_url: part.image })));
    else say("assistant", parts.flatMap((part) => ("text" in part ? [{ type: "output_text" as const, text: part.text }] : [])));
    for (const call of message.tool_calls ?? []) {
      // Of Mitt's own: a provider's may be missing or come twice.
      const call_id = `call_${++calls}`;
      open.push({ call, call_id });
      items.push({ type: "function_call", call_id, name: nameInCodex(call.tool_name), arguments: JSON.stringify(call.input_args ?? {}) });
    }
  }
  leaveOpen();
  const last = items.at(-1);
  if (last?.type === "message" && last.role === "assistant") say("user", [{ type: "input_text", text: GO_ON }]);
  return items;
}

type Part = { readonly text: string } | { readonly image: string };

function partsOf({ content, text }: Message): Part[] {
  if (!content?.length) return text.trim() ? [{ text }] : [];
  return content.flatMap((part): Part[] => {
    if (part.type === "text") return part.text ? [{ text: part.text }] : [];
    const image = part.type === "image" ? addressOf(part.source) : undefined;
    return [image ? { image } : { text: `[${part.name ?? part.source?.media_type ?? part.type}: Codex takes no ${part.type}]` }];
  });
}

const addressOf = (source: ContentPart["source"]): string | undefined => (source?.type === "base64" ? `data:${source.media_type};base64,${source.data}` : source?.url);

/** Messages that go back with a tool's result. */
export const returned = (messages: ReadonlyArray<Message>): Returned[] =>
  messages.flatMap(partsOf).map((part) => ("text" in part ? { type: "inputText", text: part.text } : { type: "inputImage", imageUrl: part.image }));

/** A result as the model reads it. */
export function resultText({ status, data, message }: ToolResult["result"]): string {
  const text = data == null ? "" : typeof data === "string" ? data : JSON.stringify(data);
  return status === "success" ? text : `Error: ${message ?? "Unknown error"}\n${text}`.trim();
}

/** The longest name of a tool that OpenAI takes. */
const LONGEST_NAME = 128;

/**
 * A tool's name in Codex, which keeps those of MCP's tools for itself, and has
 * OpenAI's rules for the rest. One bad name would cost the whole turn. The
 * same name always gives the same, and no two give one.
 */
export function nameInCodex(name: string): string {
  const own = /^(mcp(__.*)?|exec_command)$/s.test(name) ? `mitt_${name}` : name;
  const plain = own.replace(/[^A-Za-z0-9_-]/g, "_");
  if (plain === own && own.length <= LONGEST_NAME) return own;
  const mark = createHash("sha256").update(name).digest("hex").slice(0, 8);
  return `${plain.slice(0, LONGEST_NAME - mark.length - 1)}_${mark}`;
}

/** A tool as Codex takes it. */
export const toolInCodex = (tool: Tool<unknown>) => ({
  type: "function" as const,
  name: nameInCodex(tool.name),
  description: tool.description,
  inputSchema: withoutTuples(getToolJsonSchema(tool, { objectRoot: true })),
});

/** Codex refuses a schema that lists the items of an array one by one, as MCP servers do in older ones: it takes any of them in each place. */
function withoutTuples(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutTuples);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, key === "items" && Array.isArray(inner) ? { anyOf: inner.map(withoutTuples) } : withoutTuples(inner)]));
}
