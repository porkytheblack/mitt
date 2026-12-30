import type { ToolResultData } from "glove-core";
import { DaemonError, type ThreadState } from "mitt-daemon/client";
import { z } from "zod";
import { chartsIn } from "mitt-web/charts";
import { OPEN_TERMINAL_TOOL, SEND_MESSAGE_TOOL, type SentMessage } from "../../../src/protocol.js";
import { INSTEAD_OF_DEAD, deadAddresses } from "../addresses.js";
import { filesOf, ownFiles } from "../files.js";
import type { PartnerContext } from "../run-context.js";
import type { AnyTool } from "./tool.js";

/**
 * How it speaks to the person. The message is this call, as the transcript
 * keeps it: clients show the text, and with it what the session made or asks,
 * and a link there.
 */
export function sendMessageTool(run: PartnerContext, runId: string, conversationId: string): AnyTool {
  return {
    name: SEND_MESSAGE_TOOL,
    description: `Sends your user a message in this conversation. They have it at once. What you write beside a call instead reaches nobody. It is for a few sentences: facts, numbers, lists and pictures go on a terminal, with ${OPEN_TERMINAL_TOOL}.`,
    inputSchema: z.strictObject({
      text: z.string().trim().min(1).max(8_000).describe("What to say. Markdown works, a little of it, but no tables"),
      session: z.string().min(1).optional().describe("The id of the session it is about, which they can then open from the message"),
      files: z.array(z.string().min(1)).max(20).optional().describe("What goes with the message. With session, what that one made: a result it handed over, by name, or a file or folder in its own, by path. Without, the path of a file you made or were given. Your user sees it here and can save it; a folder with an index.html is a web page they open from here, and a site or repository a session handed over is a card with links"),
    }),
    async do({ text, session: id, files: names = [] }: { readonly text: string; readonly session?: string; readonly files?: ReadonlyArray<string> }): Promise<ToolResultData> {
      try {
        const about = id === undefined ? undefined : await sessionCalled(id, run);
        const shown = toBeShown(text);
        if (shown) throw new NotSent(`${shown} belongs on a terminal, where your user sees it properly. Open one with ${OPEN_TERMINAL_TOOL}, and say in your message only what it comes to.`);
        const dead = await deadAddresses(text);
        if (dead.length) throw new NotSent(`nothing answers at ${dead.join(" or ")}, so your user would open nothing. ${INSTEAD_OF_DEAD}`);
        const files = !names.length ? [] : await (about ? filesOf(about, names, run, runId) : ownFiles(names, run, runId, conversationId)).catch(notSent);
        run.word.tell();
        const asks = about?.approvals.map(({ id, reason }) => ({ id, ...(reason ? { reason } : {}) })) ?? [];
        // What it may allow itself, and nothing has a use for, isn't theirs to be asked.
        const untrusted = (about?.untrusted ?? []).filter(({ reserved, wanted }) => reserved || wanted).map(({ key, kind, title, detail, source }) => ({ key, kind, title, detail, source }));
        const sent: SentMessage = { ...(about ? { session: linkTo(about) } : {}), ...(files.length ? { files, ...(about ? {} : { keptIn: conversationId }) } : {}), ...(asks.length ? { asks } : {}), ...(untrusted.length ? { untrusted } : {}) };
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

/** What in a message is to look at, not to read as one. */
function toBeShown(text: string): string | undefined {
  if (chartsIn(text).length) return "a chart";
  const lines = outsideCode(text);
  if (lines.some((line, index) => /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line) && lines[index - 1]?.includes("|"))) return "a table";
  return lines.some((line) => /!\[[^\]\n]*\]\(\s*https?:/i.test(line)) ? "a picture" : undefined;
}

const outsideCode = (text: string): string[] => text.replace(/^ {0,3}(`{3,}|~{3,})[^]*?(^ {0,3}\1|$(?![^]))/gm, "").replace(/`[^`\n]*`/g, "").split("\n");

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
