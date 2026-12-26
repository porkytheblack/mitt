import { z } from "zod";
import type { Origin } from "./plugins/types.js";

const Names = z.array(z.string().trim().min(1).max(200)).max(500);

/**
 * What the person switched off, by name as it is used (`review`, or
 * `plugin:review` for a plugin's part). In their config it holds everywhere;
 * the same block in a project's settings, which the daemon keeps, holds in
 * that project. Off in either is off, and a plugin that is off takes
 * everything it came with. What is off isn't offered to the agent or under
 * `/`, isn't started, and isn't asked about.
 */
export const OffLists = z.object({
  plugins: Names.optional(),
  skills: Names.optional(),
  commands: Names.optional(),
  agents: Names.optional(),
  /** MCP servers. */
  servers: Names.optional(),
}).strict();
export type OffLists = z.infer<typeof OffLists>;
export type OffKind = keyof OffLists;

const KINDS = Object.keys(OffLists.shape) as OffKind[];

/** Everywhere (the person's config), and in one project (its settings). */
export interface OffPlaces {
  readonly user?: OffLists;
  readonly project?: OffLists;
}

/** The lists a project's settings hold. Any client may write there, so what isn't a list of names is passed over. */
export function offListsOf(value: unknown): OffLists {
  const given = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  return Object.fromEntries(KINDS.flatMap((kind) => {
    const names = Names.safeParse(given[kind]);
    return names.success && names.data.length ? [[kind, names.data]] : [];
  }));
}

/** Where something is switched off, if it is: everywhere, or only in this project. */
export function offIn(places: OffPlaces, kind: OffKind, name: string): Origin | undefined {
  if (places.user?.[kind]?.includes(name)) return "user";
  return places.project?.[kind]?.includes(name) ? "project" : undefined;
}

/** The lists with a name taken in or out; undefined when nothing is off any more. */
export function switched(lists: OffLists | undefined, kind: OffKind, name: string, on: boolean): OffLists | undefined {
  const names = (lists?.[kind] ?? []).filter((other) => other !== name);
  const next = { ...lists, [kind]: on ? names : [...names, name] };
  const kept = Object.entries(next).filter(([, list]) => list?.length);
  return kept.length ? Object.fromEntries(kept) : undefined;
}

/** The lists after something was given another name: off before, off still. */
export function renamed(lists: OffLists | undefined, kind: OffKind, from: string, to: string): OffLists | undefined {
  if (!lists?.[kind]?.includes(from)) return lists;
  return switched(switched(lists, kind, from, true), kind, to, false);
}
