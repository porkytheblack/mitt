import { redacting } from "../../../src/tools/result.js";
import { serverDesk, serverTools } from "../../../src/tools/servers.js";
import type { PartnerContext } from "../run-context.js";
import type { AnyTool } from "./tool.js";

/** Finding MCP servers for its sessions, and putting one before the person in this conversation. */
export function partnerServerTools(run: PartnerContext, threadId: string): AnyTool[] {
  const { daemon, roots, redact } = run;
  return serverTools({
    desk: serverDesk(daemon),
    threadId,
    async projectAt(folder) {
      const { root } = await roots.choose(daemon, folder, false);
      const project = (await daemon.instances()).find((one) => one.root === root);
      if (!project) throw new Error(`${folder} is no project Mitt knows. mitt_projects lists those there are.`);
      return project.id;
    },
    // The card is something for them to look at, as a terminal is.
    onSuggested: () => void (run.untold = false),
  }).map((tool) => redacting(tool, redact));
}
