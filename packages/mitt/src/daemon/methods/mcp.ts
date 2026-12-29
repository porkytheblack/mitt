import type { AppMethod } from "mitt-daemon";
import { z } from "zod";
import { Decision } from "../../project/config.js";
import { accountAt, signIn } from "../../setup/accounts.js";
import { ServerDefinition, checkServer, permit, removeServer, saveServer, serverNamed, standingView } from "../../setup/servers.js";
import { setupOf } from "../../setup/view.js";
import { paramsOf, scopeOf, scoped } from "./params.js";

const Named = scoped({ name: z.string() });
const Saved = scoped({ name: z.string(), server: ServerDefinition, replace: z.string().optional() });
/** A tool's own name: one tool, never a pattern for several. */
const ToolName = z.string().min(1).max(200).regex(/^[^*?]+$/, "tool is the name of one tool.");
const Permitted = scoped({ server: z.string(), tool: ToolName.optional(), decision: Decision.nullable() });

const Client = z.object({ clientId: z.string().trim().min(1), clientSecret: z.string().trim().min(1).optional() }).strict();
const SignInAsked = scoped({ name: z.string(), as: z.string().optional(), account: z.string().optional(), client: Client.nullable().optional(), returnTo: z.string().optional() });
const SignInStateAsked = z.object({ id: z.string(), waitMs: z.number().optional() }).strict();
const SignInFinished = z.object({ id: z.string(), url: z.string() }).strict();
const SignInId = z.object({ id: z.string() }).strict();
const AccountNamed = scoped({ name: z.string(), account: z.string(), as: z.string() });
const AccountOf = scoped({ name: z.string(), account: z.string() });
const UnusedAccount = scoped({ account: z.string() });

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
  /**
   * Begins a sign-in to a server, for an account the person calls `as`, or for the `account` that signs in again:
   * `{ projectId?, name, as?, account?, client?, returnTo? }`. Answers with the service's page, or with what it
   * wants first. `returnTo` is the page the browser goes back to afterwards.
   */
  "mcp.signIn": async (params, call) => {
    const { projectId, ...asked } = paramsOf(SignInAsked, params);
    return signIn(call, await scopeOf(call, projectId), asked);
  },
  /** How a sign-in stands, at once or when that changes: `{ id, waitMs? }`. */
  "mcp.signInState": async (params, call) => call.plugin("mcp.signInState", paramsOf(SignInStateAsked, params)),
  /** Finishes one with the address the browser ended at, for a browser on another computer: `{ id, url }`. */
  "mcp.finishSignIn": async (params, call) => call.plugin("mcp.finishSignIn", paramsOf(SignInFinished, params)),
  /** Gives one up: `{ id }`. */
  "mcp.cancelSignIn": async (params, call) => call.plugin("mcp.cancelSignIn", paramsOf(SignInId, params)),
  /** Gives an account of a server another name: `{ projectId?, name, account, as }`. */
  "mcp.renameAccount": async (params, call) => {
    const { projectId, name, account, as } = paramsOf(AccountNamed, params);
    const scope = await scopeOf(call, projectId);
    const { id } = await accountAt(call, scope, name, account);
    await call.plugin("mcp.renameAccount", { account: id, name: as });
    return standingView(call, scope, serverNamed(scope, name));
  },
  /** Signs an account of a server out: `{ projectId?, name, account }`. */
  "mcp.signOut": async (params, call) => {
    const { projectId, name, account } = paramsOf(AccountOf, params);
    const scope = await scopeOf(call, projectId);
    const { id } = await accountAt(call, scope, name, account);
    await call.plugin("mcp.signOut", { account: id });
    return standingView(call, scope, serverNamed(scope, name));
  },
  /** Signs out an account whose server isn't here any more: `{ projectId?, account }`. */
  "mcp.signOutUnused": async (params, call) => {
    const { projectId, account } = paramsOf(UnusedAccount, params);
    await call.plugin("mcp.signOut", { account });
    return setupOf(call, await scopeOf(call, projectId));
  },
};
