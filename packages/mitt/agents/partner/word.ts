import type { IGloveRunnable } from "glove-core";
import { OPEN_TERMINAL_TOOL, tellsNothing } from "../../src/protocol.js";

/**
 * What the person has had of a turn so far, and whether they wait for an
 * answer. A client shows them what was put before them, and in a turn without
 * any of that the last thing the agent wrote: only that it had nothing to say
 * is shown to nobody.
 */
export class Word {
  /** Nothing was put before them since the turn began, or since anything reached it: its last words will be. */
  untold = true;
  /** They said something, and there is nothing yet that they will see in answer. */
  owed = false;

  /** Something was put before them. */
  tell(): void {
    this.untold = false;
    this.owed = false;
  }

  /** Something reached the agent, from them or from elsewhere. */
  hear(fromPerson: boolean): void {
    this.untold = true;
    this.owed ||= fromPerson;
  }

  /** The agent wrote something. */
  write(text: string): void {
    if (!tellsNothing(text)) this.owed = false;
  }

  /** Keeps count of what the agent writes, and of the terminals it opens: one that is open is in front of the person, as a message is. */
  follow(agent: IGloveRunnable): void {
    // A summary of the conversation is written to nobody.
    let summing = false;
    agent.addSubscriber({
      record: async (type, data) => {
        if (type === "compaction_start" || type === "compaction_end") summing = type === "compaction_start";
        if (!summing && (type === "model_response" || type === "model_response_complete")) this.write((data as { readonly text?: string }).text ?? "");
        const { tool_name: tool, result } = data as { readonly tool_name?: string; readonly result?: { readonly status?: string } };
        if (type === "tool_use_result" && tool === OPEN_TERMINAL_TOOL && result?.status === "success") this.tell();
      },
    });
  }
}
