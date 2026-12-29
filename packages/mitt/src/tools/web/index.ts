import type { WebConfig } from "../../project/web-config.js";
import type { AnyTool } from "../result.js";
import { webFetchTool } from "./fetch.js";
import { researchTools } from "./research.js";
import { webSearchTool } from "./search.js";
import { xTools } from "./x.js";

/**
 * The tools for the web, by the person's settings: `web_fetch` always, and
 * what the services they set up are good for. `current`: the config as it is
 * at a call.
 */
export function webTools(web: WebConfig, current: () => Promise<{ readonly web?: WebConfig }> = async () => ({ web })): AnyTool[] {
  const search = webSearchTool(web);
  return [webFetchTool(web), ...(search ? [search] : []), ...researchTools(web?.services?.parallel, async () => (await current()).web), ...xTools(web?.services?.x)];
}
