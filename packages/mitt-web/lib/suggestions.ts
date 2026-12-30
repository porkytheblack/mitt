import { useEffect, useMemo, useState } from "react";
import type { IconName, TileKind } from "@/components/ui/Icon";
import { api } from "./api";
import type { AgentView, FileMatch } from "./setup";
import { mentionOf, type Trigger } from "./triggers";
import type { SlashCommand } from "./types";

// What the menu over the composer offers for the word being typed: for `/`,
// what the page can do and the commands and skills Mitt can run; for `@`,
// agents, files and folders.

/** Something the page itself does, for a `/name` or from the palette: nothing is sent. */
export interface PageAction {
  readonly name: string;
  readonly about: string;
  readonly icon: IconName;
  readonly keys?: string;
  /** Only in the palette: not worth a `/name`. */
  readonly quiet?: true;
  readonly run: () => void;
}

/** What the page does for a message that is only a `/name`, written out in full. */
export function actionIn(text: string, actions: ReadonlyArray<PageAction>): PageAction | undefined {
  const name = /^\/([\w:-]+)$/.exec(text.trim())?.[1];
  return name === undefined ? undefined : actions.find((action) => action.name === name);
}

export interface Suggestion {
  readonly id: string;
  readonly group: "Mitt" | "Commands" | "Skills" | "Agents" | "Files";
  readonly name: string;
  /** Before the name, quieter: the folder a file is in. */
  readonly within?: string;
  readonly about?: string;
  /** What to type after it, or its keys. */
  readonly hint?: string;
  readonly tile: TileKind;
  readonly icon: IconName;
  /** What takes the place of the word typed. */
  readonly insert?: string;
  /** Or what it does instead. */
  readonly run?: () => void;
  /** A folder can be walked into. */
  readonly into?: string;
}

const EACH = 6;
/** The page's own actions, before anything narrows them: fewer beside the project's commands and skills. */
const BESIDE = 4;
const ALONE = 7;
const SETTLE_MS = 70;

const WORST = 4;

/** How well a name fits what was typed: 0 is best, undefined not at all. */
function fit(name: string, query: string): number | undefined {
  if (!query) return 1;
  const [own, wanted] = [name.toLowerCase(), query.toLowerCase()];
  if (own === wanted) return 0;
  if (own.startsWith(wanted)) return 1;
  // `plugin:name` is found by its own name too.
  if (own.includes(`:${wanted}`) || own.includes(`-${wanted}`)) return 2;
  return own.includes(wanted) ? 3 : undefined;
}

interface Fitting<T> {
  readonly item: T;
  readonly score: number;
}

function best<T extends { readonly name: string }>(items: ReadonlyArray<T>, query: string, most = EACH): Fitting<T>[] {
  return items
    .flatMap((item) => {
      const score = fit(item.name, query);
      return score === undefined ? [] : [{ item, score }];
    })
    .sort((a, b) => a.score - b.score || a.item.name.localeCompare(b.item.name))
    .slice(0, most);
}

const commandSuggestion = (command: SlashCommand): Suggestion => ({
  id: `${command.kind}/${command.name}`,
  group: command.kind === "skill" ? "Skills" : "Commands",
  name: command.name,
  about: command.description,
  ...(command.argumentHint ? { hint: command.argumentHint } : {}),
  tile: command.kind === "skill" ? "agent" : "search",
  icon: command.kind === "skill" ? "book" : "slash",
  insert: `/${command.name}`,
});

const actionSuggestion = ({ name, about, keys, icon, run }: PageAction): Suggestion => ({
  id: `do/${name}`,
  group: "Mitt",
  name,
  about,
  ...(keys ? { hint: keys } : {}),
  tile: "mitt",
  icon,
  run,
});

/**
 * What a `/` offers: commands, skills and what the page does itself. The kind
 * whose names fit best comes first, so that Enter takes what was typed whole
 * and not a longer name that has it inside.
 */
export function slashSuggestions(query: string, commands: ReadonlyArray<SlashCommand>, actions: ReadonlyArray<PageAction>): Suggestion[] {
  // The person's own command wins over the page's action of the same name.
  const own = new Set(commands.map((command) => command.name));
  const does = actions.filter((action) => !action.quiet && !own.has(action.name));
  const offered = query ? best(does, query) : does.slice(0, commands.length >= BESIDE ? BESIDE : ALONE).map((item) => ({ item, score: 1 }));
  const runs = (kind: SlashCommand["kind"]) => best(commands.filter((command) => command.kind === kind), query);
  return [shown(runs("command"), commandSuggestion), shown(runs("skill"), commandSuggestion), shown(offered, actionSuggestion)]
    .sort((a, b) => a.score - b.score)
    .flatMap(({ list }) => list);
}

/** Items as the menu shows them, with how well the best of them fits; none fit worst. */
const shown = <T>(found: ReadonlyArray<Fitting<T>>, suggestion: (item: T) => Suggestion) => ({ score: found[0]?.score ?? WORST, list: found.map(({ item }) => suggestion(item)) });

function fileSuggestion({ path, kind }: FileMatch): Suggestion {
  const clean = path.replace(/\/$/, "");
  const cut = clean.lastIndexOf("/") + 1;
  return {
    id: `${kind}/${clean}`,
    group: "Files",
    name: clean.slice(cut) + (kind === "folder" ? "/" : ""),
    ...(cut ? { within: clean.slice(0, cut) } : {}),
    tile: kind === "folder" ? "read" : "quiet",
    icon: kind === "folder" ? "folder" : "file",
    insert: mentionOf(clean),
    ...(kind === "folder" ? { into: /\s/.test(clean) ? `@"${clean}/` : `@${clean}/` } : {}),
  };
}

const NO_FILES: ReadonlyArray<FileMatch> = [];

/** Files that match, read as the person types. `failed`: the daemon can't search (an older one). */
function useFiles(root: string | undefined, query: string | undefined): { matches: ReadonlyArray<FileMatch>; reading: boolean; failed: boolean } {
  const [found, setFound] = useState<{ readonly query: string; readonly matches: ReadonlyArray<FileMatch>; readonly failed: boolean }>();
  useEffect(() => {
    if (!root || query === undefined) {
      setFound(undefined);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      api.searchFiles(root, query).then(
        ({ matches }) => live && setFound({ query, matches, failed: false }),
        () => live && setFound({ query, matches: NO_FILES, failed: true }),
      );
    }, SETTLE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [root, query]);
  return { matches: query === undefined ? NO_FILES : found?.matches ?? NO_FILES, reading: query !== undefined && found?.query !== query, failed: found?.failed ?? false };
}

export interface Suggestions {
  readonly list: ReadonlyArray<Suggestion>;
  /** The files are still being read. */
  readonly reading: boolean;
}

export function useSuggestions(
  trigger: Trigger | undefined,
  { actions, commands, agents, root }: { actions: ReadonlyArray<PageAction>; commands: ReadonlyArray<SlashCommand>; agents: ReadonlyArray<AgentView>; root: string | undefined },
): Suggestions {
  const mention = trigger?.kind === "mention" ? trigger.query : undefined;
  const files = useFiles(root, mention);
  const kind = trigger?.kind;
  const query = trigger?.query ?? "";
  const list = useMemo<Suggestion[]>(() => {
    if (!kind) return [];
    if (kind === "mention") {
      return [
        ...best(agents, query, 3).map(
          ({ item: { id, name, description } }): Suggestion => ({ id, group: "Agents", name, about: description, tile: "agent", icon: "subagent", insert: `@${name}` }),
        ),
        ...files.matches.map(fileSuggestion),
      ];
    }
    return slashSuggestions(query, commands, actions);
  }, [kind, query, actions, commands, agents, files.matches]);
  return { list, reading: files.reading };
}
