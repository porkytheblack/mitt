import type { PartnerContext } from "../run-context.js";
import { preferencesTool } from "./preferences.js";
import { reminderTools } from "./reminders.js";
import { repositoryTools } from "./repositories.js";
import { sendMessageTool } from "./send-message.js";
import { partnerServerTools } from "./servers.js";
import { sessionTools } from "./sessions.js";
import type { AnyTool } from "./tool.js";
import { partnerWebTools } from "./web.js";

export const partnerTools = (run: PartnerContext, { runId, conversationId }: { readonly runId: string; readonly conversationId: string }): AnyTool[] => [
  sendMessageTool(run, runId),
  ...sessionTools(run),
  ...repositoryTools(run),
  ...partnerServerTools(run, conversationId),
  ...partnerWebTools(run),
  ...reminderTools(run),
  preferencesTool(run),
];
