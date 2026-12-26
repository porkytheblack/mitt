import type { FoundryRuntime } from "glove-foundry";
import { cut } from "../text.js";

type Message = Awaited<ReturnType<FoundryRuntime["conversationTranscript"]>>["messages"][number];

/** Whether a message is one somebody sent, rather than what a tool answered or the app put into the conversation. */
const isSent = (message: Message): boolean =>
  message.sender === "user" && !message.tool_results?.length && !message.framework_context && !message.is_compaction && !message.is_compaction_request && !message.is_skill_injection;

/** What the agent said last, since the last message it was sent; undefined when it said nothing. */
export function lastWords(messages: ReadonlyArray<Message>): string | undefined {
  for (const message of [...messages].reverse()) {
    if (isSent(message)) return undefined;
    if (message.sender === "agent" && message.text.trim()) return message.text;
  }
  return undefined;
}

const MAX_TITLE = 60;

/** What to call a thread that begins with this message: how it begins, on one line. */
export function titleOf(message: string | ReadonlyArray<{ readonly text?: string }>): string | undefined {
  const text = typeof message === "string" ? message : message.map((part) => part.text ?? "").join(" ");
  return cut(text.replace(/[\p{Cc}\s]+/gu, " ").trim(), MAX_TITLE) || undefined;
}
