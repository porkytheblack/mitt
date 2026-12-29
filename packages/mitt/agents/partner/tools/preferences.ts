import { PreferencesChange, type PartnerPreferences } from "../../../src/partner/preferences.js";
import type { PartnerContext } from "../run-context.js";
import { spoken, type AnyTool } from "./tool.js";

export const preferencesTool = ({ daemon }: PartnerContext): AnyTool =>
  spoken({
    name: "set_preferences",
    description: "Changes what you go by, when your user asks for it. Give only what changes; it holds from now on.",
    takes: PreferencesChange.shape,
    async run(change, signal) {
      const { name, person, timeZone, brief, briefOn } = await daemon.callApp<PartnerPreferences>("partner.set", change, signal);
      return `You are called ${name}. ${person ? `You call them ${person}. ` : ""}Their time zone is ${timeZone}. ${briefOn ? `The morning brief comes at ${brief}.` : "There is no morning brief."}`;
    },
  });
