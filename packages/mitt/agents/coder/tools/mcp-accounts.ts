import type { McpCallToolResult, McpToolCaller, McpToolDef } from "glove-mcp";

/** A server that has answered. */
export interface Caller {
  readonly tools: ReadonlyArray<McpToolDef>;
  callTool(tool: string, input: unknown): Promise<McpCallToolResult>;
}

/** A server as one of the accounts the person has there. */
export interface AccountCaller extends Caller {
  /** What the person calls it. */
  readonly account: string;
}

type Schema = Readonly<Record<string, unknown>> & { readonly properties?: Readonly<Record<string, unknown>>; readonly required?: ReadonlyArray<string> };

/** The field that says whose account a call is for, clear of any the tool has itself. */
const fieldFor = ({ properties = {} }: Schema): string => ["account", "signed_in_as", "mitt_account"].find((name) => !Object.hasOwn(properties, name))!;

/**
 * One server for all of the person's accounts there: each tool once, with a
 * field for which account it is to be used as, that the server never sees.
 */
export function withAccounts(server: string, callers: ReadonlyArray<AccountCaller>): { connection: McpToolCaller; tools: McpToolDef[] } {
  const offered = new Map<string, { readonly tool: McpToolDef; readonly field: string; readonly by: Map<string, AccountCaller> }>();
  for (const caller of callers) {
    for (const tool of caller.tools) {
      const found = offered.get(tool.name) ?? { tool, field: fieldFor(tool.inputSchema as Schema), by: new Map<string, AccountCaller>() };
      found.by.set(caller.account, caller);
      offered.set(tool.name, found);
    }
  }
  return {
    connection: {
      namespace: server,
      async callTool(name, input) {
        const { field, by } = offered.get(name)!;
        const { [field]: account, ...rest } = (input ?? {}) as Record<string, unknown>;
        const caller = typeof account === "string" ? by.get(account) : undefined;
        if (!caller) throw new Error(`${field} must be one of: ${[...by.keys()].join(", ")}.`);
        return caller.callTool(name, rest);
      },
    },
    tools: [...offered.values()].map(({ tool, field, by }) => {
      const { properties, required, ...schema } = tool.inputSchema as Schema;
      const account = { type: "string", enum: [...by.keys()], description: `Whose ${server} account to use.` };
      return { ...tool, inputSchema: { type: "object", ...schema, properties: { [field]: account, ...properties }, required: [field, ...(required ?? [])] } };
    }),
  };
}
