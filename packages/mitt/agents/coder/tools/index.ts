import type { RunConfig } from "../../../src/project/config.js";
import type { ToolGroup } from "../../../src/project/kits/format.js";
import type { Places } from "../../../src/project/places.js";
import type { Redactor } from "../../../src/project/redact.js";
import { BROWSER_WRITE_TOOLS } from "./browser.js";
import { editFileTool, readFileTool, writeFileTool } from "./files.js";
import { redacting, type AnyTool } from "../../../src/tools/result.js";
import { grepTool, listTool } from "./search.js";
import type { ThreadCommands } from "../background.js";
import { bashOutputTool, bashTool, runChecksTool } from "./shell.js";
import { viewImageTool, type ImageViewer } from "./vision.js";
import { MAKING_TOOLS, abilityTools, type Studio } from "../../../src/tools/abilities.js";
import { webTools } from "../../../src/tools/web/index.js";

export { redacting, type AnyTool } from "../../../src/tools/result.js";

/** Tools that cannot change anything: plan mode and the explorer get only these. */
export function readOnlyTools(places: Places, redact: Redactor): AnyTool[] {
  return [readFileTool(places), listTool(places), grepTool(places)].map((tool: AnyTool) => redacting(tool, redact));
}

export const WRITE_TOOLS = new Set(["write_file", "edit_file", "bash", "bash_output", "run_checks", ...BROWSER_WRITE_TOOLS, ...MAKING_TOOLS]);

export interface Toolbox {
  /** The project, which is all that is written, and where else the agent may read. */
  readonly places: Places;
  readonly config: RunConfig;
  readonly redact: Redactor;
  /** With one, `view_image` too: the images it loads go to this agent's next model call. */
  readonly viewer?: ImageViewer;
  /** The config with the person's settings as they are at each call (see `bashTool`). */
  readonly current?: () => Promise<RunConfig>;
  /** With these, `bash` can start commands that keep running, and `bash_output` reads and stops them. */
  readonly background?: ThreadCommands;
  /** With one, tools for what the person set a model for: making pictures, listening to a recording. */
  readonly studio?: Studio;
  /** Groups of tools the kit in use leaves out. The ones for files are always there. */
  readonly off?: ReadonlyArray<ToolGroup>;
}

/** Every tool Mitt works with on the project itself, gated by its permission settings. */
export function mittTools({ places, config, redact, viewer, current, background, studio, off = [] }: Toolbox): AnyTool[] {
  const { ws } = places;
  const tools: AnyTool[] = [writeFileTool(ws, config), editFileTool(ws, config)];
  if (!off.includes("shell")) tools.push(bashTool(ws, config, current, background), ...(background ? [bashOutputTool(background)] : []));
  // A kit that leaves the checks out has none in the config.
  if (Object.keys(config.checks ?? {}).length > 0) tools.push(runChecksTool(ws, config));
  const seeing: AnyTool[] = viewer && !off.includes("vision") ? [redacting(viewImageTool(places, viewer), redact)] : [];
  // Reading the web changes nothing here, so plan mode keeps it; web_fetch
  // asks first for any host the person hasn't listed, and a longer research
  // for what it costs.
  const web = off.includes("web") ? [] : webTools(config.web, current).map((tool) => redacting(tool, redact));
  const others = studio ? abilityTools(studio).map((tool) => redacting(tool, redact)) : [];
  return [...readOnlyTools(places, redact), ...seeing, ...web, ...others, ...tools.map((tool) => redacting(tool, redact))];
}
