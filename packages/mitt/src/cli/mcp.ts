import { remoteNow, thisComputer } from "../client/link.js";
import { Folders } from "../mcp/folders.js";
import { mcpServer, type McpOptions } from "../mcp/server.js";
import { serveOnStdio } from "../mcp/stdio.js";
import { demoContext } from "../models/demo.js";
import { mittLine } from "../state/here.js";
import { mittVersion } from "../state/version.js";
import { folderThere, remoteTo } from "./place.js";

export const MCP_HELP = `  mitt mcp [--project <folder>] [--approve]
                               an MCP server, for another agent to give Mitt work:
                               claude mcp add mitt -- mitt mcp. What asks still comes
                               to you, unless you let that agent answer with --approve
  mitt mcp --remote <name>  the same for another computer's Mitt`;

export interface McpCommand {
  readonly remote?: string;
  /** Where it works when the agent names no project. Default here: the folder it is started in. */
  readonly project?: string;
  /** Lets the agent answer for the person, and work in any folder. */
  readonly approve: boolean;
}

/**
 * `mitt mcp`: Mitt for the agent that starts this, until that agent is
 * gone. Its standard output is the protocol's; what is for the person goes to
 * standard error, which agents keep in a log.
 */
export async function mcpCommand(command: McpCommand): Promise<number> {
  const options = command.remote === undefined ? await here(command) : await there(command, command.remote);
  await serveOnStdio(mcpServer({ ...options, version: await mittVersion(), context: demoContext() }));
  return 0;
}

type Side = Omit<McpOptions, "version" | "context">;

async function here({ project, approve }: McpCommand): Promise<Side> {
  const folders = await Folders.from(project ?? process.cwd());
  return {
    reach: async () => ({ link: thisComputer, approve }),
    approve,
    where: "this computer",
    page: await mittLine("web"),
    folders,
    ...(folders.start === undefined ? {} : { project: folders.start }),
  };
}

async function there({ project, approve }: McpCommand, name: string): Promise<Side> {
  // Asked now as well, for a name or a token that is missing to be told where this is set up.
  const first = await remoteTo(name);
  const now = remoteNow(name);
  return {
    async reach() {
      const remote = await now();
      return { link: remote.link, approve: approve || remote.approve };
    },
    approve: approve || first.approve,
    where: `the computer called ${name}`,
    page: await mittLine("web", "--remote", name),
    folders: await Folders.from(process.cwd()),
    ...(project === undefined ? {} : { project: folderThere(project) }),
  };
}
