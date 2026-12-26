import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { IconName, TileKind } from "@/components/ui/Icon";
import { api } from "./api";
import type { SessionInfo, Settings } from "./types";

// A kit is what Mitt is set up for: how it goes about one kind of work, with
// the skills, commands and tools for it. Coding is one; 3D modelling another.

/** What a tool of the kit needs on this computer. */
export interface KitNeed {
  readonly command: string;
  /** What it is for, in a few words. */
  readonly for: string;
  readonly optional: boolean;
  readonly found: boolean;
  /** Where to get it. */
  readonly install?: string;
}

export interface KitView {
  /** Its folder's name. */
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly icon: string;
  readonly color: string;
  readonly origin: "built-in" | "user";
  readonly path: string;
  /** Messages to begin with. */
  readonly starters: ReadonlyArray<string>;
  /** Groups of tools it leaves out. */
  readonly off: ReadonlyArray<string>;
  readonly has: { readonly skills: number; readonly commands: number; readonly agents: number; readonly hooks: number; readonly servers: number };
  readonly needs: ReadonlyArray<KitNeed>;
  /** Why it can't be used. */
  readonly problem?: string;
}

export interface KitList {
  readonly kits: ReadonlyArray<KitView>;
  /** The one in use, by id. */
  readonly current: string;
  /** Where that was said: here (in the project), in its mitt.json, in the person's config, or nowhere. */
  readonly set: "here" | "mitt.json" | "config" | "default";
  /** Why the one that was chosen isn't the one in use. */
  readonly problem?: string;
}

/** The kit a session began with, in its settings. */
export const KIT_SETTING = "kit";
/** What Mitt is when nobody chose. */
export const PLAIN_KIT = "coding";

export const kitSettingOf = (settings: Settings | undefined): string | undefined => {
  const kit = settings?.[KIT_SETTING];
  return typeof kit === "string" && kit ? kit : undefined;
};

/** The icons a kit.json may name. */
const ICONS: ReadonlySet<string> = new Set<IconName>(["code", "cube", "pen", "film", "chart", "book", "flask", "music", "globe", "wrench"]);

/** Its colours: the tile that has each, and the colour itself, for its card and the glove's cuff. */
const COLOURS: Readonly<Record<string, { readonly tile: TileKind; readonly hex: string }>> = {
  blue: { tile: "edit", hex: "#3f7ff0" },
  green: { tile: "check", hex: "#35b45c" },
  purple: { tile: "search", hex: "#8763f5" },
  orange: { tile: "image", hex: "#f47645" },
  pink: { tile: "plug", hex: "#ec5a90" },
  teal: { tile: "web", hex: "#24b3a7" },
  graphite: { tile: "shell", hex: "#6b6b68" },
};

export const lookOfKit = ({ icon, color }: Pick<KitView, "icon" | "color">): { readonly icon: IconName; readonly kind: TileKind } => ({
  icon: ICONS.has(icon) ? (icon as IconName) : "box",
  kind: COLOURS[color]?.tile ?? "quiet",
});

export const colourOf = (kit: Pick<KitView, "color">): string | undefined => COLOURS[kit.color]?.hex;

/** The thread of the glove's cuff while it wears a kit; its own for the plain one. */
export const threadOf = (kit: KitView | undefined): string | undefined => (kit && kit.id !== PLAIN_KIT ? colourOf(kit) : undefined);

/** The programs a kit can't do without that aren't here. */
export const missingFrom = (kit: KitView): ReadonlyArray<KitNeed> => kit.needs.filter((need) => !need.found && !need.optional);

export interface Kits {
  /** Undefined until read, and from a daemon that has none. */
  readonly list: KitList | undefined;
  readonly error: string | undefined;
  readonly current: KitView | undefined;
  readonly of: (id: string | undefined) => KitView | undefined;
  /** What one is called, for the parts that came with it. */
  readonly titleOf: (id: string) => string;
  /** From the next session on, in the project or, without one, everywhere; `null` goes back to the default. */
  readonly use: (kit: string | null) => Promise<void>;
  readonly add: (path: string) => Promise<void>;
  readonly remove: (id: string) => Promise<void>;
}

/** The kit a session goes by: the one it began with, or what it goes on with where that can't be used any more. */
export function kitOfSession({ of }: Kits, begunWith: string, info: SessionInfo | undefined): KitView | undefined {
  const kit = of(begunWith);
  return kit && !kit.problem ? kit : of(info?.kit?.id);
}

/** The kits, and the one in use in a project, or everywhere without one. `version` reads them again. */
export function useKits(projectId: string | null, version?: unknown): Kits {
  const [read, setRead] = useState<{ readonly of: string | null; readonly list?: KitList; readonly error?: string }>({ of: null });
  const asked = useRef(0);
  const reload = useCallback(async () => {
    const ask = ++asked.current;
    const settle = (answer: { list?: KitList; error?: string }) => ask === asked.current && setRead({ of: projectId, ...answer });
    await api.kits(projectId).then(
      (list) => settle({ list }),
      (problem: unknown) => settle({ error: problem instanceof Error ? problem.message : String(problem) }),
    );
  }, [projectId]);
  useEffect(() => void reload(), [reload, version]);

  // Until the next project's are read, the last ones stay, so nothing blinks.
  const { list, error } = read;
  const of = useCallback((id: string | undefined) => list?.kits.find((kit) => kit.id === id), [list]);
  return useMemo(
    () => ({
      list,
      error,
      current: of(list?.current),
      of,
      titleOf: (id) => of(id)?.title ?? id,
      use: async (kit) => {
        asked.current++;
        setRead({ of: projectId, list: await api.useKit(projectId, kit) });
      },
      // Kits are the person's, for every project: what is in use here is read again.
      add: async (path) => {
        await api.addKit(path);
        await reload();
      },
      remove: async (id) => {
        await api.removeKit(id);
        await reload();
      },
    }),
    [list, error, of, projectId, reload],
  );
}
