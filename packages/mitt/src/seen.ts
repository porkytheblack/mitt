import type { Message } from "glove-core";

/*
 * Whether an address is one that somebody else said: a tool in its results, or
 * the person. A model may make one up, or be led to by what it read, and what
 * comes of an address leaves the conversation: it is asked for, or given to
 * somebody as the place where something is.
 */

/** Tools that ask at an address themselves: when one worked, something is there. */
const OPENERS: ReadonlySet<string> = new Set(["web_fetch", "browser_navigate"]);

const isWhole = (address: string): boolean => address.includes("://");

/** Whether the text has it, not as a part of a longer one. A full stop after it ends the sentence. */
export function holds(text: string, address: string): boolean {
  for (let at = text.indexOf(address); at >= 0; at = text.indexOf(address, at + 1)) {
    const ends = /^(?:[.,;:!?]*(?:$|[\s"'`<>)\]}\\|*\u001b]))/.test(text.slice(at + address.length, at + address.length + 8));
    // `lamps.example` isn't `my-lamps.example`, nor somebody's mail address.
    if (ends && (isWhole(address) || at === 0 || !/[\w.@/-]/.test(text[at - 1]!))) return true;
  }
  return false;
}

/**
 * Whether a tool's result holds one of these forms of an address. One the
 * agent gave the tool itself is only said back to it, and counts for nothing.
 */
export function toldByTool(forms: ReadonlyArray<string>, messages: ReadonlyArray<Message>, isFrom: (tool: string) => boolean = () => true): boolean {
  const calls = new Map(messages.flatMap(({ tool_calls: made = [] }) => made.map((call) => [call.uid ?? call.id, textIn(call.input_args)] as const)));
  return messages.some(({ tool_results: results = [] }) =>
    results.some(({ tool_name: tool, call_uid: uid, call_id: id, result }) => {
      if (!isFrom(tool) || result.status !== "success") return false;
      const given = calls.get(uid ?? id) ?? "";
      const echoed = forms.filter((form) => given.includes(form));
      if (echoed.some(isWhole)) return false;
      const text = `${textIn(result.data)}\n${result.message ?? ""}`;
      return forms.some((form) => (isWhole(form) || echoed.length === 0) && holds(text, form));
    }),
  );
}

/** Whether a tool opened one of these and found something there. */
export function openedByTool(forms: ReadonlyArray<string>, messages: ReadonlyArray<Message>): boolean {
  const worked = new Set(messages.flatMap(({ tool_results: results = [] }) => results.flatMap(({ tool_name: tool, call_uid: uid, call_id: id, result }) => (OPENERS.has(tool) && result.status === "success" ? [uid ?? id] : []))));
  return messages.some(({ tool_calls: made = [] }) => made.some(({ uid, id, input_args: input }) => worked.has(uid ?? id) && forms.includes(String((input as { readonly url?: unknown } | undefined)?.url ?? ""))));
}

/** Whether the person said one of these, in a message or in what came with it. */
export function toldByPerson(forms: ReadonlyArray<string>, messages: ReadonlyArray<Message>): boolean {
  return messages.some(({ sender, text, content = [], framework_context: framework, is_skill_injection: injected, is_compaction: summary, tool_results: results = [] }) => {
    if (sender !== "user" || framework || injected || summary || results.length > 0) return false;
    const said = [text, ...content.map((part) => part.text ?? "")].join("\n");
    return forms.some((form) => holds(said, form));
  });
}

/** Every text in a value, one below the other. */
function textIn(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value !== "object" || value === null) return "";
  return Object.values(value).map(textIn).join("\n");
}
