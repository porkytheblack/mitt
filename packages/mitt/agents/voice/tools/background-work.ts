import { z } from "zod";
import { since } from "../../../src/background.js";
import { tellFromAfar } from "../../../src/mcp/say.js";
import { spoken, type AnyTool } from "../../partner/tools/tool.js";
import { latestSessions, type CallContext } from "../context.js";

/** What the person's sessions are at. It only looks. */
export const backgroundWork = ({ daemon }: Pick<CallContext, "daemon">): AnyTool =>
  spoken({
    name: "background_work",
    description: "Shows what is going on in the background: the user's latest sessions, and with session, how that one stands and what came of it. You can only look. To have something done there, use ask_mitt.",
    takes: { session: z.string().min(1).optional().describe("One of them, by its id") },
    async run({ session }, signal) {
      if (session !== undefined) return tellFromAfar(await daemon.state(session, { signal }));
      const sessions = await latestSessions(daemon);
      return sessions.length ? sessions.map(sessionLine).join("\n") : "Nothing has been begun yet.";
    },
  });

/** One of them, in a line. */
export const sessionLine = ({ id, title, running, updatedAt, instance }: Awaited<ReturnType<typeof latestSessions>>[number]): string =>
  `- ${JSON.stringify(title ?? "untitled")}, in ${JSON.stringify(instance.name)}: ${running ? "at work or waiting" : `ended ${since(updatedAt)} ago`} (id ${id})`;
