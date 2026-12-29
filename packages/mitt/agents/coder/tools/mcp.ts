import { bridgeMcpTool, type McpToolCaller, type McpToolDef } from "glove-mcp";
import { connectMcpServer, wantsSignIn, type McpServerSpec } from "mitt-daemon/plugins/mcp";
import { mcpToolDecision, type McpToolMarks } from "../../../src/project/mcp-permissions.js";
import { mcpAllowed, serverSpec, type McpServer } from "../../../src/project/plugins.js";
import { MCP_FAILED_EVENT, mcpToolName, type Mode } from "../../../src/protocol.js";
import type { Redactor } from "../../../src/project/redact.js";
import type { Host } from "../host.js";
import type { LiveSettings } from "../live.js";
import { redacting, refused, type AnyTool } from "../../../src/tools/result.js";

export interface McpTools {
  readonly tools: AnyTool[];
  /** The servers that turned Mitt away as somebody they don't know: their tools are missing until the person signs in there. */
  readonly signIns: ReadonlyArray<string>;
  /** Closes the connections this run opened itself (none when the daemon keeps them). */
  close(): Promise<void>;
}

export interface McpToolsOptions {
  readonly servers: ReadonlyArray<McpServer>;
  readonly trusted: ReadonlySet<string>;
  /** What the person decided about the tools, as it is at each call. */
  readonly live: LiveSettings;
  readonly mode: Mode;
  readonly redact: Redactor;
  readonly host: Host;
  readonly emit: (event: { type: string; data: unknown }) => void;
}

/**
 * The tools of the MCP servers this run may use: the person's own, and the
 * project's they allowed. The daemon keeps the servers running between runs;
 * without one, the run starts them and closes them when it ends. The person's
 * and the project's rules say which tools run, ask first or aren't offered at
 * all (see src/project/mcp-permissions.ts); in plan mode only the read-only
 * ones are offered, whatever the rules allow. A server that fails to start is
 * reported and the run goes on without it; one that wants a sign-in is only
 * named, since every message would say it again.
 */
export async function mcpTools({ servers, trusted, live, mode, redact, host, emit }: McpToolsOptions): Promise<McpTools> {
  const specs = servers.filter((server) => mcpAllowed(server, trusted)).map(serverSpec);
  const signIns: string[] = [];
  const failed: Failed = (name, error, signIn) => {
    if (signIn) signIns.push(name);
    else emit({ type: MCP_FAILED_EVENT, data: { name, message: redact(error instanceof Error ? error.message : String(error)) } });
  };

  const connected = host.keepsMcp ? await viaDaemon(specs, host, failed) : await inRun(specs, failed);
  const rules = (await live.get()).mcp;
  const tools = connected.flatMap(({ connection, tools: listed }) => {
    const server = connection.namespace;
    return listed
      .map((tool) => ({ tool, marks: { name: tool.name, readOnly: tool.annotations?.readOnlyHint === true } }))
      .filter(({ marks }) => (mode !== "plan" || marks.readOnly) && mcpToolDecision(rules, server, marks).decision !== "deny")
      .map(({ tool, marks }) => redacting(ruled(bridgeMcpTool(connection, tool, false), server, marks, live), redact));
  });
  return { tools, signIns, close: async () => void (await Promise.allSettled(connected.map((server) => server.close?.()))) };
}

/** A tool under its full name that does what the rules say at each call: the person may decide otherwise while the run works. */
function ruled(tool: AnyTool, server: string, marks: McpToolMarks, live: LiveSettings): AnyTool {
  const name = mcpToolName({ server, tool: marks.name });
  const decision = async () => mcpToolDecision((await live.get()).mcp, server, marks).decision;
  return {
    ...tool,
    name,
    requiresPermission: async () => (await decision()) === "ask",
    async do(input, display, glove, signal) {
      if ((await decision()) === "deny") return refused(name);
      return tool.do(input, display, glove, signal);
    },
  };
}

type Failed = (name: string, error: unknown, signIn?: boolean) => void;

interface Connected {
  readonly connection: McpToolCaller;
  readonly tools: ReadonlyArray<McpToolDef>;
  readonly close?: () => Promise<void>;
}

/** The daemon's connections, through a stand-in that forwards calls, so glove-mcp's bridge works as it does locally. */
async function viaDaemon(specs: McpServerSpec[], host: Host, failed: Failed): Promise<Connected[]> {
  let listed;
  try {
    listed = await host.mcpTools(specs);
  } catch (error) {
    for (const spec of specs) failed(spec.name, error);
    return [];
  }
  return listed.flatMap((server) => {
    if ("error" in server) {
      failed(server.name, server.error, server.signIn);
      return [];
    }
    const connection: McpToolCaller = {
      namespace: server.name,
      callTool: (tool, input) => host.mcpCall(server.key, tool, input),
    };
    return [{ connection, tools: server.tools }];
  });
}

async function inRun(specs: McpServerSpec[], failed: Failed): Promise<Connected[]> {
  const connected = await Promise.all(
    specs.map(async (spec): Promise<Connected | undefined> => {
      try {
        const connection = await connectMcpServer(spec);
        const tools = await connection.listTools().catch(async (error: unknown) => {
          await connection.close().catch(() => undefined);
          throw error;
        });
        return { connection, tools, close: () => connection.close() };
      } catch (error) {
        failed(spec.name, error, wantsSignIn(error));
        return undefined;
      }
    }),
  );
  return connected.filter((server): server is Connected => server !== undefined);
}
