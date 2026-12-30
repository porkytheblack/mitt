import { webTools } from "../../../src/tools/web/index.js";
import { redacting, type AnyTool } from "../../../src/tools/result.js";
import type { CallContext } from "../context.js";
import { ASK_MITT, askMitt } from "./ask-mitt.js";
import { backgroundWork } from "./background-work.js";
import { HANG_UP, hangUp } from "./hang-up.js";

/** Tools that have done what they do once they were called: what the agent said along with them is all there is to say. */
export const SETTLED: ReadonlySet<string> = new Set([ASK_MITT, HANG_UP]);

/** What it does itself on a call. Nothing that takes long, and nothing the person would be asked about first: that is their own agent's. */
export function voiceTools(call: CallContext): AnyTool[] {
  const search = webTools(call.config.web).filter(({ name, requiresPermission }) => name === "web_search" && !requiresPermission);
  return [askMitt(call), backgroundWork(call), ...search, hangUp(call)].map((tool) => redacting(tool, call.redact));
}
