import type { ToolResultData } from "glove-core";
import { DaemonError, type ThreadState } from "mitt-daemon/client";
import { z } from "zod";
import { SEND_MESSAGE_TOOL, type SentMessage } from "../../../src/protocol.js";
import { deadAddresses } from "../addresses.js";
import { filesOf } from "../files.js";
import type { PartnerContext } from "../run-context.js";
import type { AnyTool } from "./tool.js";

/**
 * How it speaks to the person. The message is this call, as the transcript
 * keeps it: clients show the text, and with it what the session made or asks,
 * and a link there.
 */
export function sendMessageTool(run: PartnerContext, runId: string): AnyTool {
  return {
    name: SEND_MESSAGE_TOOL,
    description: "Sends your user a message in this conversation. It is all of you that they see.",
    inputSchema: z.strictObject({
      text: z.string().trim().min(1).max(8_000).describe("What to say. Markdown works, a little of it"),
      session: z.string().min(1).optional().describe("The id of the session it is about, which they can then open from the message"),
      files: z.array(z.string().min(1)).max(20).optional().describe("What that session made, to go with the message: a result it handed over, by name, or a file or folder in its own, by path. Your user sees it here and can save it; a folder with an index.html is a web page they open from here"),
    }),
    async do({ text, session: id, files: names = [] }: { readonly text: string; readonly session?: string; readonly files?: ReadonlyArray<string> }): Promise<ToolResultData> {
      try {
        const about = id === undefined ? undefined : await sessionCalled(id, run);
        if (!about && names.length) throw new NotSent("say in session which one the files are from");
        const dead = await deadAddresses(text);
        if (dead.length) throw new NotSent(`nothing answers at ${dead.join(" or ")}, so your user would open nothing. mitt_look says what a session has running and at which address. If the server is gone, have the session start it again and leave it running; if a page needs none, give them the page itself, in files; and if they are to start it themselves, say how without the address`);
        const files = about && names.length ? await filesOf(about, names, run, runId).catch(notSent) : [];
        run.owes = false;
        const asks = about?.approvals.map(({ id, reason }) => ({ id, ...(reason ? { reason } : {}) })) ?? [];
        // What it may allow itself, and nothing has a use for, isn't theirs to be asked.
        const untrusted = (about?.untrusted ?? []).filter(({ reserved, wanted }) => reserved || wanted).map(({ key, kind, title, detail, source }) => ({ key, kind, title, detail, source }));
        const sent: SentMessage = { ...(about ? { session: linkTo(about) } : {}), ...(files.length ? { files } : {}), ...(asks.length ? { asks } : {}), ...(untrusted.length ? { untrusted } : {}) };
        const along = [
          ...files.map(({ name }) => name),
          ...(asks.length ? ["what the session waits for, with buttons to answer it"] : []),
          ...(untrusted.length ? ["what its project may not run yet, with a button to allow it"] : []),
        ];
        return { status: "success", data: sent, message: along.length ? `They have it, with ${along.join(", ")}.` : "They have it." };
      } catch (error) {
        if (!(error instanceof NotSent)) throw error;
        return { status: "error", data: null, message: `It wasn't sent: ${error.message}` };
      }
    },
  };
}

/** Why a message didn't go, for the agent to put right. */
class NotSent extends Error {}

const notSent = (error: unknown): never => {
  throw new NotSent(error instanceof Error ? error.message : String(error), { cause: error });
};

async function sessionCalled(id: string, { daemon }: PartnerContext): Promise<ThreadState> {
  return daemon.state(id).catch((error: unknown) => {
    if (!(error instanceof DaemonError)) throw error;
    throw new NotSent(`there is no session ${JSON.stringify(id)}. mitt_projects lists the latest.`);
  });
}

const linkTo = ({ instanceId, threadId, title }: ThreadState): SentMessage["session"] => ({ projectId: instanceId, id: threadId, ...(title ? { title } : {}) });
