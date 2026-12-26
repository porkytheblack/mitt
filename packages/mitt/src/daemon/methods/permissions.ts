import type { AppMethod } from "mitt-daemon";
import { z } from "zod";
import { Decision } from "../../project/config.js";
import { MAX_PATTERN } from "../../project/patterns.js";
import { permissionsOf, setPermissions } from "../../setup/permissions.js";
import { paramsOf, scopeOf, scoped } from "./params.js";

const Change = scoped({
  edit: Decision.nullable().optional(),
  command: z.object({ pattern: z.string().trim().min(1).max(MAX_PATTERN), decision: Decision.nullable() }).strict().optional(),
});

/** What edits and shell commands may do. MCP servers' tools are decided with `mcp.permit`. */
export const permissionsMethods: Readonly<Record<string, AppMethod>> = {
  "permissions.get": async (params, call) => permissionsOf(await scopeOf(call, paramsOf(scoped({}), params).projectId)),
  /** `{ projectId?, edit?, command?: { pattern, decision } }`, with `null` to take a rule away. */
  "permissions.set": async (params, call) => {
    const { projectId, ...change } = paramsOf(Change, params);
    await setPermissions(call, await scopeOf(call, projectId), change);
    return permissionsOf(await scopeOf(call, projectId));
  },
};
