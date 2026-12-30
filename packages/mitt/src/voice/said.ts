import type { Message } from "glove-core";
import { SEND_MESSAGE_TOOL, tellsNothing } from "../protocol.js";
import { isTheirs, wordsOf } from "../partner/conversations.js";

/** Something that was said in a conversation with the person's own agent, as they saw it. */
export interface SaidBefore {
  readonly by: "person" | "agent";
  readonly text: string;
}

/** The last things the person and their agent said to each other: what it sent, or its last words where it sent nothing. */
export function lastSaid(messages: ReadonlyArray<Message>, most: number): SaidBefore[] {
  const said: SaidBefore[] = [];
  /** What it wrote last in a turn, which they see if it sent nothing in it. */
  let ending = "";
  let hasSent = false;
  const endTurn = (): void => {
    if (!hasSent && !tellsNothing(ending)) said.push({ by: "agent", text: ending });
    ending = "";
    hasSent = false;
  };
  for (const message of messages) {
    if (message.sender === "agent") {
      const sent = (message.tool_calls ?? []).flatMap(({ tool_name, input_args }) => (tool_name === SEND_MESSAGE_TOOL ? [String((input_args as { readonly text?: unknown } | undefined)?.text ?? "")] : []));
      for (const text of sent) said.push({ by: "agent", text });
      hasSent ||= sent.length > 0;
      ending = message.text;
      continue;
    }
    if (message.tool_results?.length) continue;
    endTurn();
    const text = isTheirs(message) ? wordsOf(message) : "";
    if (text) said.push({ by: "person", text });
  }
  endTurn();
  return said.slice(-most);
}
