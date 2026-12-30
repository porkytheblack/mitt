import type { IGloveRunnable } from "glove-core";
import { OPEN_TERMINAL_TOOL, SEND_MESSAGE_TOOL, SUGGEST_SERVER_TOOL, tellsNothing, type SentMessage } from "../../src/protocol.js";
import type { PartnerContext } from "./run-context.js";

/*
 * While the person is on a call from this conversation, what is put before
 * them here is told to them there as well, by the agent that talks. All of it
 * stands in the chat in any case.
 */

interface Terminal {
  readonly title?: string;
  readonly tabs?: ReadonlyArray<{ readonly name?: string; readonly headline?: unknown; readonly content?: string }>;
}

const MOST = 2_000;

/** What a call is told of something that was put before the person; undefined of what isn't. */
export function toBeTold(tool: string, input: unknown, result: unknown): string | undefined {
  if (tool === SEND_MESSAGE_TOOL) {
    const { text } = input as { readonly text: string };
    const { files = [], asks = [], untrusted = [] } = (result ?? {}) as SentMessage;
    return [
      text,
      ...(files.length ? [`(With it, in the chat: ${files.map(({ name }) => name).join(", ")}.)`] : []),
      ...(asks.length || untrusted.length ? ["(Something waits in the chat for them to allow or deny. They do that there, not on the call.)"] : []),
    ].join("\n");
  }
  if (tool === OPEN_TERMINAL_TOOL) {
    const { title, tabs = [] } = input as Terminal;
    const shown = tabs.map(({ name, headline, content }) => [name, headline && JSON.stringify(headline), content].filter(Boolean).join(": ")).filter(Boolean).join("\n");
    return `(On their screen now, in the chat, to look at or to choose from there: ${JSON.stringify(title ?? "something")}.)${shown ? `\n${shown}` : ""}`;
  }
  if (tool === SUGGEST_SERVER_TOOL) return "(In the chat stands a service that they can add with a tap, if they want it.)";
  return undefined;
}

export interface OnCall {
  /** They get this as a message too: the last words of a turn that sent none. */
  say(text: string): void;
  /** All of it is on its way. */
  done(): Promise<void>;
}

/** Follows what a turn puts before the person, and has the call they are on told of it. */
export function tellOnCall(agent: IGloveRunnable, { daemon }: Pick<PartnerContext, "daemon">, { runId, conversationId }: { readonly runId: string; readonly conversationId: string }): OnCall {
  const inputs = new Map<string, unknown>();
  let telling: Promise<unknown> = Promise.resolve();
  const tell = (id: string, text: string): void => {
    // In the order it came. The chat has it, so that a call isn't told is no reason to fail.
    telling = telling.then(() => daemon.callApp("voice.word", { threadId: conversationId, word: `${runId}-${id}`, text: text.slice(0, MOST) })).catch(() => undefined);
  };
  agent.addSubscriber({
    record: async (type, data) => {
      // By Glove's own id of a call: with some models the provider's isn't the same in both.
      const { uid } = data as { readonly uid?: string };
      if (!uid) return;
      if (type === "tool_use_start") inputs.set(uid, (data as { readonly input: unknown }).input);
      if (type !== "tool_use_result" || !inputs.has(uid)) return;
      const { tool_name: tool, result } = data as { readonly tool_name: string; readonly result?: { readonly status?: string; readonly data?: unknown } };
      const told = result?.status === "success" ? toBeTold(tool, inputs.get(uid), result.data) : undefined;
      inputs.delete(uid);
      if (told) tell(uid, told);
    },
  });
  return {
    say: (text) => {
      if (!tellsNothing(text)) tell("last", text);
    },
    done: async () => void (await telling),
  };
}
