import type { Message } from "glove-core";

/*
 * Claude Code condenses its own sessions. When a conversation can't go on in
 * one, as after a turn that was cut off, Claude reads the whole transcript
 * again. That can be far more than the session held by then, and more than
 * the model takes.
 */

/** Few characters to a token, as in code and logs: what is counted with this is hardly ever more than it says. */
const CHARS_PER_TOKEN = 1.6;

/** The most of each long text of a tool that is sent, less with each time that all of it was still too long. */
const CUTS: ReadonlyArray<number> = [8_000, 2_000, 500];

/** How many tokens it takes at most to read a transcript from its last summary on. */
export function tokensToRead(messages: ReadonlyArray<Message>): number {
  const from = messages.map((message) => message.is_compaction === true).lastIndexOf(true);
  let chars = 0;
  for (const { text, content, tool_calls, tool_results } of messages.slice(Math.max(0, from))) {
    chars += content?.length ? content.reduce((sum, part) => sum + (part.text?.length ?? 0), 0) : text.length;
    for (const { input_args } of tool_calls ?? []) chars += lengthOf(input_args);
    for (const { result } of tool_results ?? []) chars += lengthOf(result.data) + (result.message?.length ?? 0);
  }
  return Math.ceil(chars / CHARS_PER_TOKEN);
}

const lengthOf = (value: unknown): number => (typeof value === "string" ? value.length : (JSON.stringify(value) ?? "").length);

export const isTooLong = (error: unknown): boolean => error instanceof Error && /prompt is too long/i.test(error.message);

/** What to cut long texts to next, after they were sent like this. Nothing when there is no more to be had. */
export const shorterThan = (most: number | undefined): number | undefined => CUTS.find((cut) => most === undefined || cut < most);

/** The same messages with what tools were given and gave back cut to so many characters a text. What people and the agent said stays whole. */
export function withShortTexts(messages: ReadonlyArray<Message>, most: number): Message[] {
  return messages.map((message) => ({
    ...message,
    ...(message.tool_calls ? { tool_calls: message.tool_calls.map((call) => ({ ...call, input_args: shortened(call.input_args, most) })) } : {}),
    ...(message.tool_results ? { tool_results: message.tool_results.map((one) => ({ ...one, result: { ...one.result, data: shortened(one.result.data, most) } })) } : {}),
  }));
}

function shortened<T>(value: T, most: number): T {
  if (value === undefined) return value;
  return JSON.parse(JSON.stringify(value), (_, inner: unknown) => (typeof inner === "string" && inner.length > most ? cut(inner, most) : inner)) as T;
}

/** Its beginning and its end, for a log says at the end how it went. */
function cut(text: string, most: number): string {
  const half = Math.floor(most / 2);
  return `${text.slice(0, half)}\n[… ${text.length - 2 * half} characters left out here: the conversation is too long …]\n${text.slice(-half)}`;
}
