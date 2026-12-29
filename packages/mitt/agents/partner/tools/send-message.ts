import type { ToolResultData } from "glove-core";
import { DaemonError } from "mitt-daemon/client";
import { z } from "zod";
import { SEND_MESSAGE_TOOL, type SentMessage } from "../../../src/protocol.js";
import type { PartnerContext } from "../run-context.js";
import type { AnyTool } from "./tool.js";

/**
 * How it speaks to the person. The message is this call, as the transcript
 * keeps it: clients show the text, and a link to the session beside it.
 */
export function sendMessageTool(run: PartnerContext): AnyTool {
  return {
    name: SEND_MESSAGE_TOOL,
    description: "Sends your user a message in this conversation. It is all of you that they see.",
    inputSchema: z.strictObject({
      text: z.string().trim().min(1).max(8_000).describe("What to say. Markdown works, a little of it"),
      session: z.string().min(1).optional().describe("The id of the session it is about, which they can then open from the message"),
    }),
    async do({ session: id }: { readonly text: string; readonly session?: string }): Promise<ToolResultData> {
      let session: SentMessage["session"];
      if (id !== undefined) {
        try {
          const { instanceId, threadId, title } = await run.daemon.state(id);
          session = { projectId: instanceId, id: threadId, ...(title ? { title } : {}) };
        } catch (error) {
          if (!(error instanceof DaemonError)) throw error;
          return { status: "error", data: null, message: `It wasn't sent: there is no session ${JSON.stringify(id)}. mitt_projects lists the latest.` };
        }
      }
      run.owes = false;
      return { status: "success", data: { ...(session ? { session } : {}) } satisfies SentMessage, message: "They have it." };
    },
  };
}
