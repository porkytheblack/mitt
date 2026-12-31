import type { AppMethod } from "mitt-daemon";
import { chatGptMethods } from "./chatgpt.js";
import { configMethods } from "./config.js";
import { kitsMethods } from "./kits.js";
import { mcpMethods } from "./mcp.js";
import { modelsMethods } from "./models.js";
import { partnerMethods } from "./partner.js";
import { permissionsMethods } from "./permissions.js";
import { profilesMethods } from "./profiles.js";
import { remotesMethods } from "./remotes.js";
import { resultsMethods } from "./results.js";
import { sessionMethods } from "./session.js";
import { setupMethods } from "./setup.js";
import { suggestionMethods } from "./suggestions.js";
import { voiceMethods } from "./voice.js";

/** Mitt's own API, for its clients: `POST /daemon/app/<name>`. */
export const mittMethods: Readonly<Record<string, AppMethod>> = {
  ...configMethods,
  ...chatGptMethods,
  ...modelsMethods,
  ...sessionMethods,
  ...resultsMethods,
  ...kitsMethods,
  ...setupMethods,
  ...mcpMethods,
  ...suggestionMethods,
  ...permissionsMethods,
  ...remotesMethods,
  ...partnerMethods,
  ...profilesMethods,
  ...voiceMethods,
};
