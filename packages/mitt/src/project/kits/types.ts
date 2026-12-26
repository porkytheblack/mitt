import type { KitDefaults, KitLook, KitNeed, ToolGroup } from "./format.js";

/** Mitt's own, or one of the person's. A project can name a kit, never bring one. */
export type KitOrigin = "built-in" | "user";

/**
 * What Mitt is set up for: how it goes about one kind of work, with the
 * skills, commands and tools for it. Coding is one, 3D modelling another.
 */
export interface Kit extends KitLook {
  /** Its folder's name. */
  readonly id: string;
  readonly root: string;
  readonly origin: KitOrigin;
  readonly title: string;
  readonly description: string;
  /** What the agent is told it does, and how it goes about it: the kit's part of the prompt. */
  readonly role: string;
  /** Messages to begin with. */
  readonly starters: ReadonlyArray<string>;
  /** Groups of tools its work has no use for. */
  readonly off: ReadonlyArray<ToolGroup>;
  /** Settings that count where neither the person nor the project says anything. */
  readonly defaults: KitDefaults;
  /** Programs its work uses. */
  readonly needs: ReadonlyArray<KitNeed>;
}

/** A folder that is there to be a kit and can't be used as one. */
export interface BrokenKit {
  readonly id: string;
  readonly root: string;
  readonly origin: KitOrigin;
  /** What is wrong with it, for whoever wrote it. */
  readonly problem: string;
}

export type FoundKit = Kit | BrokenKit;

export const isUsable = (found: FoundKit): found is Kit => !("problem" in found);
