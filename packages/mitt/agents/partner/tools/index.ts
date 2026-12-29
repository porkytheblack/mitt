import type { PartnerContext } from "../run-context.js";
import { preferencesTool } from "./preferences.js";
import { reminderTools } from "./reminders.js";
import { repositoryTools } from "./repositories.js";
import { sendMessageTool } from "./send-message.js";
import { sessionTools } from "./sessions.js";
import type { AnyTool } from "./tool.js";
import { partnerWebTools } from "./web.js";

export const partnerTools = (run: PartnerContext, runId: string): AnyTool[] => [
  sendMessageTool(run, runId),
  ...sessionTools(run),
  ...repositoryTools(run),
  ...partnerWebTools(run),
  ...reminderTools(run),
  preferencesTool(run),
];
