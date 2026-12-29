import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";

// Skills and plugins from elsewhere: what is at a place, what one of them
// brings, and what is newer. The daemon's `skills.*`, `plugins.*` and
// `updates.*` methods answer in these shapes.

/** A folder of a repository at a commit. */
export interface SourceView {
  /** `owner/repo`, with its host unless that is GitHub. */
  readonly title: string;
  readonly repository: string;
  /** The folder in it; empty for the top. */
  readonly path: string;
  readonly ref?: string;
  readonly commit: string;
  readonly page?: string;
  readonly marketplace?: string;
}

/** Where the daemon looked, to give back when something of it is wanted. */
export type LookedAt = { readonly repository: string; readonly path: string; readonly ref?: string; readonly commit: string } | { readonly folder: string };

export interface SkillOffer {
  readonly name: string;
  readonly description: string;
  readonly path: string;
  readonly scripts: ReadonlyArray<string>;
  readonly files: number;
  readonly problem?: string;
}

export interface SkillLook {
  readonly from: LookedAt;
  readonly source?: SourceView;
  readonly skills: ReadonlyArray<SkillOffer>;
  /** The ones the person asked for by name, and names that aren't there. */
  readonly asked: ReadonlyArray<string>;
  readonly missing: ReadonlyArray<string>;
  readonly plugins: number;
  readonly more: number;
}

export interface PluginOffer {
  readonly name: string;
  readonly title?: string;
  readonly description: string;
  readonly category?: string;
  readonly version?: string;
  readonly author?: string;
  readonly repository?: string;
  readonly problem?: string;
}

export interface PluginLook {
  readonly from: LookedAt;
  readonly source?: SourceView;
  readonly marketplace?: { readonly name: string; readonly description?: string; readonly owner?: string };
  readonly plugins: ReadonlyArray<PluginOffer>;
  readonly asked: ReadonlyArray<string>;
  readonly missing: ReadonlyArray<string>;
}

export interface TakenAt {
  readonly commit: string;
  readonly marketplace?: string;
}

/** What would run or connect because of a plugin. */
export interface Runs {
  readonly hooks: ReadonlyArray<{ readonly event: string; readonly matcher?: string; readonly command: string }>;
  readonly servers: ReadonlyArray<{ readonly name: string; readonly runs: string; readonly transport: "stdio" | "http"; readonly lacks?: string; readonly signsIn?: "yes" | "maybe" }>;
}

type Named = { readonly name: string; readonly description: string };

export interface PluginDetails extends Runs {
  readonly name: string;
  readonly description: string;
  readonly version?: string;
  readonly author?: string;
  readonly source: SourceView;
  readonly at: TakenAt;
  readonly skills: ReadonlyArray<Named>;
  readonly commands: ReadonlyArray<Named>;
  readonly agents: ReadonlyArray<Named>;
  readonly scripts: ReadonlyArray<string>;
  readonly needs: ReadonlyArray<string>;
  readonly unused: ReadonlyArray<string>;
  readonly problems: ReadonlyArray<string>;
  readonly problem?: string;
}

export interface UpdateState {
  readonly id: string;
  readonly state: "current" | "newer" | "gone" | "unknown";
  readonly problem?: string;
}

export interface Changes {
  readonly id: string;
  readonly at: TakenAt;
  readonly source: SourceView;
  readonly version?: string;
  readonly added: ReadonlyArray<string>;
  readonly changed: ReadonlyArray<string>;
  readonly removed: ReadonlyArray<string>;
  readonly runs: Runs;
  readonly scripts: ReadonlyArray<string>;
  readonly editedHere: boolean;
}

/** "acme/tools, skills/pdf, at 1a2b3c4". */
export const whereFrom = ({ title, path, commit }: SourceView): string => [title, ...(path ? [path] : []), `at ${commit.slice(0, 7)}`].join(", ");

/** Those of a list that have every word of what was typed in what is said of them. */
export function matching<T extends { readonly name: string; readonly description: string; readonly category?: string; readonly title?: string }>(items: ReadonlyArray<T>, query: string): ReadonlyArray<T> {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter((item) => words.every((word) => `${item.name} ${item.title ?? ""} ${item.description} ${item.category ?? ""}`.toLowerCase().includes(word)));
}

export interface Updates {
  /** By the id of what they are about; undefined until somebody has looked. */
  readonly states: ReadonlyMap<string, UpdateState> | undefined;
  readonly looking: boolean;
  readonly problem: string | undefined;
  readonly look: () => void;
  /** One was taken: it is as new as what is there. */
  readonly taken: (id: string) => void;
}

/** What is newer in a project, or among the person's own. It is looked up when they ask: each lookup goes to where things came from. */
export function useUpdates(projectId: string | null): Updates {
  const [states, setStates] = useState<ReadonlyMap<string, UpdateState>>();
  const [looking, setLooking] = useState(false);
  const [problem, setProblem] = useState<string>();
  const asked = useRef(0);
  useEffect(() => {
    asked.current++;
    setStates(undefined);
    setLooking(false);
    setProblem(undefined);
  }, [projectId]);
  const look = useCallback(() => {
    const ask = ++asked.current;
    setLooking(true);
    setProblem(undefined);
    api
      .updates(projectId)
      .then(
        (found) => ask === asked.current && setStates(new Map(found.map((state) => [state.id, state]))),
        (cause: unknown) => ask === asked.current && setProblem(cause instanceof Error ? cause.message : String(cause)),
      )
      .finally(() => ask === asked.current && setLooking(false));
  }, [projectId]);
  const taken = useCallback((id: string) => setStates((was) => was && new Map([...was, [id, { id, state: "current" }]])), []);
  return { states, looking, problem, look, taken };
}
