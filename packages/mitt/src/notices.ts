import type { FoundryEvent } from "glove-foundry";
import { HOOK_FAILED_EVENT, HOOK_HALTED_EVENT, KIT_PROBLEM_EVENT, MCP_FAILED_EVENT, PROMPT_BLOCKED_EVENT } from "./protocol.js";

/** Why a turn ended on a reply that isn't whole, and what to do about it. */
function unfinished({ reason, stop_reason: said }: Readonly<Record<string, unknown>>): string {
  if (reason === "empty") return "The model sent back nothing. Send your message again.";
  if (reason !== "declined") return "The reply stopped at the most the model may write. Ask it to go on.";
  // A Bedrock guardrail writes its own message in the reply's place, and that one is kept.
  const kept = said === "guardrail_intervened" ? "" : ", so none of its reply is kept";
  return `The model declined to answer${typeof said === "string" ? ` (${said})` : ""}${kept}. Put it another way, or choose another model.`;
}

/** What there is to know of a turn besides the agent's reply, from something it reported: a server that didn't start, a hook that failed. */
export function noticeOf(event: Pick<FoundryEvent, "type" | "data">): string | undefined {
  const data = (event.data ?? {}) as Readonly<Record<string, unknown>>;
  // What the agent itself reports arrives as `agent.<glove event>`.
  switch (event.type.replace(/^agent\./, "")) {
    case "model_response_incomplete":
      // Otherwise Glove has asked the model for the rest itself.
      return data.continued === true ? undefined : unfinished(data);
    case KIT_PROBLEM_EVENT:
      return String(data.problem);
    case MCP_FAILED_EVENT:
      return `MCP server ${String(data.name)} didn't start: ${String(data.message)}`;
    case HOOK_FAILED_EVENT:
      return `A hook failed (${String(data.event)}: ${String(data.command)}): ${String(data.message)}`;
    case HOOK_HALTED_EVENT:
      return `A hook stopped the turn: ${String(data.reason)}`;
    case PROMPT_BLOCKED_EVENT:
      return `A hook refused a message, so the agent never got it: ${String(data.reason)}`;
    default:
      return undefined;
  }
}
