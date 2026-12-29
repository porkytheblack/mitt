import type { AppMethod } from "mitt-daemon";
import { z } from "zod";
import { findListed } from "../../setup/registry.js";
import { openScope } from "../../setup/scope.js";
import { addSuggested, checkSuggested, declineSuggested, registryOf, suggest, suggested } from "../../setup/suggestions.js";
import { paramsOf } from "./params.js";

const Id = z.string().regex(/^[\w-]{1,100}$/);
const Named = z.object({ threadId: Id, id: Id });
const Asks = z.array(z.object({
  name: z.string().regex(/^[A-Za-z][\w-]{0,99}$/, "The name of a header or a variable is letters, digits, - and _."),
  about: z.string().optional(),
  optional: z.literal(true).optional(),
}).strict()).max(8);
const Asked = z.object({
  threadId: Id,
  projectId: z.string().min(1).optional(),
  listing: z.string().min(1).max(300).optional(),
  name: z.string().trim().min(1).max(100).optional(),
  url: z.string().max(2_000).optional(),
  command: z.string().max(1_000).optional(),
  args: z.array(z.string().max(1_000)).max(50).optional(),
  asks: Asks.optional(),
  why: z.string().optional(),
  everywhere: z.boolean().optional(),
}).strict();
const Adding = Named.extend({ everywhere: z.boolean(), values: z.record(z.string(), z.string().max(20_000)).optional() }).strict();
const Words = z.object({ query: z.string().trim().min(1).max(200) }).strict();

/** Servers that agents find and suggest, and what the person does with them. */
export const suggestionMethods: Readonly<Record<string, AppMethod>> = {
  /** The MCP servers a registry has under these words: `{ query }`. */
  "mcp.find": async (params, call) => {
    const { query } = paramsOf(Words, params);
    return findListed(registryOf(await openScope(call, undefined)), query, { signal: call.signal });
  },
  /** An agent puts a server before the person: `{ threadId, projectId?, listing | name with url or command, why?, everywhere? }`. Adds nothing. */
  "suggestions.make": async (params, call) => suggest(call, paramsOf(Asked, params)),
  /** One as it stands: `{ threadId, id }`. */
  "suggestions.get": async (params, call) => suggested(call, paramsOf(Named.strict(), params)),
  /** The person adds it: `{ threadId, id, everywhere, values? }`, with what they typed for what it asks. Again, for one that doesn't work with what they typed first. */
  "suggestions.add": async (params, call) => addSuggested(call, paramsOf(Adding, params)),
  /** Connects one that was added, once the person has signed in say: `{ threadId, id }`. */
  "suggestions.check": async (params, call) => checkSuggested(call, paramsOf(Named.strict(), params)),
  /** The person leaves it out: `{ threadId, id }`. */
  "suggestions.decline": async (params, call) => declineSuggested(call, paramsOf(Named.strict(), params)),
};
