import type { AppMethod } from "mitt-daemon";
import { z } from "zod";
import { Decision } from "../../project/config.js";
import { ServerDefinition, checkServer, permit, removeServer, saveServer } from "../../setup/servers.js";
import { setupOf } from "../../setup/view.js";
import { paramsOf, scopeOf, scoped } from "./params.js";

const Named = scoped({ name: z.string() });
const Saved = scoped({ name: z.string(), server: ServerDefinition, replace: z.string().optional() });
/** A tool's own name: one tool, never a pattern for several. */
const ToolName = z.string().min(1).max(200).regex(/^[^*?]+$/, "tool is the name of one tool.");
const Permitted = scoped({ server: z.string(), tool: ToolName.optional(), decision: Decision.nullable() });

/** The person's MCP servers, and what the tools of any server may do. */
export const mcpMethods: Readonly<Record<string, AppMethod>> = {
  /** Adds a server to the person's config, with a project for that one alone: `{ projectId?, name, server, replace? }`. */
  "mcp.save": async (params, call) => {
    const { projectId, ...change } = paramsOf(Saved, params);
    await saveServer(call, await scopeOf(call, projectId), change);
    return setupOf(call, await scopeOf(call, projectId));
  },
  /** Takes one of the person's servers out of their config: `{ projectId?, name }`. */
  "mcp.remove": async (params, call) => {
    const { projectId, name } = paramsOf(Named, params);
    await removeServer(call, await scopeOf(call, projectId), name);
    return setupOf(call, await scopeOf(call, projectId));
  },
  /** Connects a server now and answers how it stands, with its tools: `{ projectId?, name }`. A failure is an answer, not an error. */
  "mcp.check": async (params, call) => {
    const { projectId, name } = paramsOf(Named, params);
    return checkServer(call, await scopeOf(call, projectId), name);
  },
  /** Decides what a tool, or a whole server, may do: `{ projectId?, server, tool?, decision }`, with `null` for the default. */
  "mcp.permit": async (params, call) => {
    const { projectId, ...asked } = paramsOf(Permitted, params);
    return permit(call, await scopeOf(call, projectId), asked);
  },
};
