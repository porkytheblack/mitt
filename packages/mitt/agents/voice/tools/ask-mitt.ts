import { randomUUID } from "node:crypto";
import { z } from "zod";
import { spoken, type AnyTool } from "../../partner/tools/tool.js";
import type { CallContext } from "../context.js";

export const ASK_MITT = "ask_mitt";

/** Passes something on to the person's own agent. The answer comes as word from it, not as this one's result. */
export const askMitt = ({ daemon, call, log, signals }: CallContext): AnyTool =>
  spoken({
    name: ASK_MITT,
    description: "Passes a task or a question on to the user's own agent, Mitt, which has their projects, services, files and time. It returns at once, and Mitt sees to it meanwhile. You hear when there is an answer. Say in the same breath that you are passing it on.",
    takes: { message: z.string().trim().min(1).max(4_000).describe("What the user wants, with all they said about it that matters, in their words where the words matter. Mitt hears nothing of the call but this") },
    async run({ message }) {
      await daemon.callApp("voice.ask", { id: call.id, ask: randomUUID(), text: message });
      await log.ask(message);
      signals.emit("asked", message);
      return "Mitt has it. You hear of it when there is an answer. Go on talking.";
    },
  });
