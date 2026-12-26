import type { AppCall, AppMethod } from "mitt-daemon";
import { z } from "zod";
import { addKit, kitsOf, removeKit, useKit } from "../../setup/kits.js";
import { openScope } from "../../setup/scope.js";
import type { KitList } from "../../setup/types.js";
import { paramsOf, scopeOf, scoped } from "./params.js";

const Used = scoped({ kit: z.string().min(1).nullable() });

const kitsNow = async (call: AppCall, projectId?: string | null): Promise<KitList> => kitsOf(await scopeOf(call, projectId));

/** What Mitt can be set up for, and what it is: every method answers the kits there are and the one in use. */
export const kitsMethods: Readonly<Record<string, AppMethod>> = {
  "kits.list": (params, call) => kitsNow(call, paramsOf(scoped({}), params).projectId),
  /** Chooses the kit new sessions begin with, with a project only there: `{ projectId?, kit }`, with `null` to go back. */
  "kits.use": async (params, call) => {
    const { projectId, kit } = paramsOf(Used, params);
    await useKit(call, await scopeOf(call, projectId), kit);
    return kitsNow(call, projectId);
  },
  /** Lists a kit's folder in the person's config: `{ path }`. */
  "kits.add": async (params, call) => {
    const { path } = paramsOf(z.object({ path: z.string() }).strict(), params);
    await addKit(call, await openScope(call, undefined), path);
    return kitsNow(call);
  },
  /** Takes one of the person's kits away: `{ id }`. */
  "kits.remove": async (params, call) => {
    const { id } = paramsOf(z.object({ id: z.string() }).strict(), params);
    await removeKit(call, await openScope(call, undefined), id);
    return kitsNow(call);
  },
};
