import type { AgentEvent, IGloveRunnable } from "glove-core";
import { OPEN_TERMINAL_TOOL } from "../../src/protocol.js";
import type { PartnerContext } from "./run-context.js";

/*
 * What it shows the person besides words: options to choose from, a form, a
 * list to go through. Foundry gives it the tools and tells it of the answer,
 * the daemon serves what it opened, and clients draw it where it was opened.
 */

/** The tools for them, all of which its model has. */
export const TERMINAL_TOOLS = [OPEN_TERMINAL_TOOL, "glove_terminal_update", "glove_terminal_check", "glove_terminal_answer"] as const;

/** The person answered one, which is their word as much as a message is. */
export const isAnswer = ({ source, kind }: AgentEvent): boolean => source === "foundry:terminal" && kind === "terminal.answered";

/** One that is open is in front of the person, as a message is. */
export function countOpened(agent: IGloveRunnable, run: PartnerContext): void {
  agent.addSubscriber({
    async record(type, data) {
      const { tool_name: tool, result } = data as { readonly tool_name?: string; readonly result?: { readonly status?: string } };
      if (type === "tool_use_result" && tool === OPEN_TERMINAL_TOOL && result?.status === "success") run.owes = false;
    },
  });
}
