import type { WebConfig } from "../../../src/project/web-config.js";
import { readUserConfig } from "../../../src/project/config.js";
import { fail, redacting, type AnyTool } from "../../../src/tools/result.js";
import { abilityTools } from "../../../src/tools/abilities.js";
import { webTools } from "../../../src/tools/web/index.js";
import type { PartnerContext } from "../run-context.js";

/** What a call comes back with when the person would be asked for it first, by tool. */
const NEEDS_A_YES: Readonly<Record<string, string>> = {
  web_fetch: "This site isn't on the list your user lets Mitt read without asking.",
  research_start: "Your user wants to be asked before each longer research, since it costs them money.",
  make_picture: "Your user wants to be asked before each picture, since it costs them money.",
  make_video: "Your user wants to be asked before each video, since it costs them money.",
  make_speech: "Your user wants to be asked before each recording, since it costs them money.",
};

/**
 * What a session has for the web, by the same settings and from the same
 * code. In a session some calls wait until the person allows them. Nobody can
 * allow anything here, so those aren't made.
 */
export const partnerWebTools = ({ config, redact }: Pick<PartnerContext, "config" | "redact">, current: () => Promise<{ readonly web?: WebConfig }> = readUserConfig): AnyTool[] =>
  webTools(config.web, current).map((tool) => redacting(unasked(tool), redact));

/** Its tools for what its own model can't do, by the same rule. */
export const partnerAbilityTools = ({ studio, redact }: Pick<PartnerContext, "studio" | "redact">): AnyTool[] => abilityTools(studio).map((tool) => redacting(unasked(tool, "Models"), redact));

function unasked({ requiresPermission, ...tool }: AnyTool, where = "Browser and web"): AnyTool {
  return {
    ...tool,
    async do(input, ...call) {
      const asks = typeof requiresPermission === "function" ? await requiresPermission(input) : requiresPermission;
      if (!asks) return tool.do(input, ...call);
      return fail(`${NEEDS_A_YES[tool.name] ?? "Your user has to allow this first."} You can't ask for that here, so it wasn't done. A session can: hand it the question with mitt_start, and your user allows it there. Or tell your user, who can change what asks under ${where} in the settings.`);
    },
  };
}
