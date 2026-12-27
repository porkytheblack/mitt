import { settingsOf, type DaemonApp } from "mitt-daemon";
import { personFloor, whyAsked, type CallPlace } from "../project/floor.js";
import { loadProject } from "../project/load.js";
import { mcpRulePlaces } from "../project/mcp-permissions.js";
import { allowedCommandsOf, withAllowedCommands } from "../project/permissions.js";
import { folderRules, sandboxRules } from "../project/rules.js";
import { trustedKeys } from "../project/trust.js";
import { ALLOWED_COMMANDS_SETTING, MCP_PERMISSIONS_SETTING, REVIEW_EVENT, type ReviewEvent } from "../protocol.js";
import { uploadsDir } from "../state/paths.js";

type About = NonNullable<DaemonApp["aboutApproval"]>;
type Place = Parameters<About>[1];

/** What to tell whoever may answer a call: that only the person may allow it, or why it asks. */
export const aboutApproval: About = async ({ toolName, toolInput, toolCallUid }, where) => {
  const reserved = personFloor(await callPlace(where), toolName, toolInput);
  if (reserved) return { reserved: true, reason: reserved };
  const reason = reviewersReason(where.events, toolCallUid) ?? whyAsked(toolName);
  return reason ? { reason } : {};
};

/** The rules where a thread works, as the person's settings make them now: what its run goes by too (see live.ts). */
async function callPlace({ instance: { root: project, agent }, thread }: Place): Promise<CallPlace> {
  const { root, elsewhere } = thread.workspace;
  const settings = settingsOf(agent.context);
  const { layers, config } = await loadProject(elsewhere ? project : root, { trusted: trustedKeys(agent.context), settings, session: thread.settings, project });
  return {
    config: withAllowedCommands(config, allowedCommandsOf(settings[ALLOWED_COMMANDS_SETTING])),
    mcp: mcpRulePlaces(layers, settings[MCP_PERMISSIONS_SETTING]),
    rules: elsewhere ? sandboxRules : folderRules(root),
    uploads: uploadsDir(thread.id),
  };
}

/** Why auto mode's reviewer left a call with the person, if it looked at it. */
function reviewersReason(events: Place["events"], uid: string | undefined): string | undefined {
  if (uid === undefined) return undefined;
  const reviews = events.filter(({ type }) => type === `agent.${REVIEW_EVENT}`).map(({ data }) => data as ReviewEvent);
  const last = reviews.filter((review) => review.uid === uid).at(-1);
  // One it let through asks all the same when the session has left auto meanwhile.
  return last?.verdict === "escalate" ? last.reason : undefined;
}
