import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { MITT } from "./stage.js";

/** Another agent, as its program talks to `mitt mcp`. */
export interface Driver {
  readonly client: Client;
  /** Uses a tool, and answers with what it said. */
  use(tool: string, input?: Record<string, unknown>): Promise<string>;
  /** The same for a call that is to fail. */
  refused(tool: string, input?: Record<string, unknown>): Promise<string>;
  /** Starts a session and answers with its id. */
  start(message: string, input?: Record<string, unknown>): Promise<string>;
  close(): Promise<void>;
}

export interface DriverOptions {
  /** What the agents of the sessions it starts do (see demo-scripts.ts). */
  readonly demo: string;
  /** The folder its program was started in. */
  readonly cwd: string;
  readonly args?: ReadonlyArray<string>;
}

/** Starts one. It calls itself Claude Code. */
export async function driver({ demo, cwd, args = [] }: DriverOptions): Promise<Driver> {
  const client = new Client({ name: "claude-code", version: "1.0.0" });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [MITT, "mcp", ...args],
    cwd,
    env: { ...process.env, MITT_DEMO_SCRIPT: demo } as Record<string, string>,
    stderr: "ignore",
  }));
  const call = (name: string, input: Record<string, unknown> = {}) => client.callTool({ name, arguments: input }) as Promise<CallToolResult>;
  const said = ({ content }: CallToolResult) => content.map((part) => (part.type === "text" ? part.text : `(${part.type})`)).join("\n");
  const use = async (tool: string, input?: Record<string, unknown>) => {
    const result = await call(tool, input);
    assert.ok(!result.isError, `${tool}: ${said(result)}`);
    return said(result);
  };
  return {
    client,
    use,
    async refused(tool, input) {
      const result = await call(tool, input);
      assert.ok(result.isError, `${tool} wasn't refused: ${said(result)}`);
      return said(result);
    },
    async start(message, input) {
      const text = await use("mitt_start", { message, ...input });
      const id = /Session "([^"]+)"/.exec(text)?.[1];
      assert.ok(id, text);
      return id;
    },
    close: () => client.close(),
  };
}
