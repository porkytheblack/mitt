import { spoken, type AnyTool } from "../../partner/tools/tool.js";
import type { CallContext } from "../context.js";

export const HANG_UP = "hang_up";

/** Ends the call, once what the agent is saying has been heard. */
export const hangUp = ({ signals }: Pick<CallContext, "signals">): AnyTool => ({
  ...spoken({
    name: HANG_UP,
    description: "Ends the call. Use it when the user says goodbye or wants to stop. Say your goodbye along with it: the line stays open until it has been heard.",
    takes: {},
    async run() {
      signals.emit("hangUp");
      return "The call is over.";
    },
  }),
  deferred: true,
});
