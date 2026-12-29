import { bridgeMcpTool, type McpToolCaller, type McpToolDef } from "glove-mcp";
import { connectMcpServer, wantsSignIn, type McpServerSpec } from "mitt-daemon/plugins/mcp";
import { mcpToolDecision, type McpToolMarks } from "../../../src/project/mcp-permissions.js";
import { mcpAllowed, serverSpec, type McpServer } from "../../../src/project/plugins.js";
import { accountSpec, accountsOf } from "../../../src/project/plugins/accounts.js";
import { MCP_FAILED_EVENT, mcpToolName, type Mode } from "../../../src/protocol.js";
import type { Redactor } from "../../../src/project/redact.js";
import type { Host } from "../host.js";
import type { LiveSettings } from "../live.js";
import { redacting, refused, type AnyTool } from "../../../src/tools/result.js";
import { withAccounts, type AccountCaller, type Caller } from "./mcp-accounts.js";

export interface McpTools {
  readonly tools: AnyTool[];
  /** The servers that turned Mitt away as somebody they don't know, some with the account that did: their tools are missing until the person signs in there. */
  readonly signIns: ReadonlyArray<string>;
  /** The servers with several accounts to choose from, and what the person calls those. */
  readonly accounts: ReadonlyArray<ServerAccounts>;
  /** Closes the connections this run opened itself (none when the daemon keeps them). */
  close(): Promise<void>;
}

export interface ServerAccounts {
  readonly server: string;
  readonly names: ReadonlyArray<string>;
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
 * named, since every message would say it again. A server the person is signed
 * in to with several accounts has its tools once, and a call says whose it is.
 */
export async function mcpTools({ servers, trusted, live, mode, redact, host, emit }: McpToolsOptions): Promise<McpTools> {
  const used = servers.filter((server) => mcpAllowed(server, trusted));
  const signIns: string[] = [];
  const failed: Failed = ({ name, account }, error, signIn) => {
    const who = account ? `${name} (${account})` : name;
    if (signIn) signIns.push(who);
    else emit({ type: MCP_FAILED_EVENT, data: { name: who, message: redact(error instanceof Error ? error.message : String(error)) } });
  };

  const connected = host.keepsMcp ? await viaDaemon(used, host, failed) : await inRun(used.map(serverSpec), failed);
  const rules = (await live.get()).mcp;
  const tools = connected.flatMap(({ connection, tools: listed }) => {
    const server = connection.namespace;
    return listed
      .map((tool) => ({ tool, marks: { name: tool.name, readOnly: tool.annotations?.readOnlyHint === true } }))
      .filter(({ marks }) => (mode !== "plan" || marks.readOnly) && mcpToolDecision(rules, server, marks).decision !== "deny")
      .map(({ tool, marks }) => redacting(ruled(bridgeMcpTool(connection, tool, false), server, marks, live), redact));
  });
  const accounts = connected.flatMap(({ connection, accounts: names = [] }) => (names.length ? [{ server: connection.namespace, names }] : []));
  return { tools, signIns, accounts, close: async () => void (await Promise.allSettled(connected.map((server) => server.close?.()))) };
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

/** What failed: a server, or one of the accounts it has. */
type Failed = (who: { readonly name: string; readonly account?: string }, error: unknown, signIn?: boolean) => void;

interface Connected {
  readonly connection: McpToolCaller;
  readonly tools: ReadonlyArray<McpToolDef>;
  /** What the person calls the accounts it answers as, when there are several. */
  readonly accounts?: ReadonlyArray<string>;
  readonly close?: () => Promise<void>;
}

/** The daemon's connections, through a stand-in that forwards calls, so glove-mcp's bridge works as it does locally. */
async function viaDaemon(servers: ReadonlyArray<McpServer>, host: Host, failed: Failed): Promise<Connected[]> {
  if (!servers.length) return [];
  try {
    const signedIn = await host.mcpAccounts();
    // Each server as everyone it is used as: its accounts, or nobody in particular.
    const all = servers.map((server) => {
      const accounts = accountsOf(server, signedIn);
      return { server, as: accounts.length ? accounts.map((account) => ({ account: account.name, spec: accountSpec(server, account) })) : [{ account: undefined, spec: serverSpec(server) }] };
    });
    const listed = new Map((await host.mcpTools(all.flatMap(({ as }) => as.map(({ spec }) => spec)))).map((answer) => [answer.key, answer]));
    return all.flatMap(({ server: { name }, as }): Connected[] => {
      const working = as.flatMap(({ account, spec: { key } }): (Caller & Partial<AccountCaller>)[] => {
        const answer = listed.get(key);
        if (!answer) return [];
        if ("error" in answer) {
          failed({ name, account }, answer.error, answer.signIn);
          return [];
        }
        return [{ account, tools: answer.tools, callTool: (tool, input) => host.mcpCall(key, tool, input) }];
      });
      const [only] = working;
      if (!only) return [];
      if (as.length === 1) return [{ connection: { namespace: name, callTool: only.callTool }, tools: only.tools }];
      // Who is meant is asked for even while only one of several works: a call mustn't silently be somebody else's.
      const callers = working.map((caller): AccountCaller => ({ ...caller, account: caller.account! }));
      return [{ ...withAccounts(name, callers), accounts: callers.map(({ account }) => account) }];
    });
  } catch (error) {
    for (const { name } of servers) failed({ name }, error);
    return [];
  }
}

async function inRun(specs: ReadonlyArray<McpServerSpec>, failed: Failed): Promise<Connected[]> {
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
        failed(spec, error, wantsSignIn(error));
        return undefined;
      }
    }),
  );
  return connected.filter((server): server is Connected => server !== undefined);
}
