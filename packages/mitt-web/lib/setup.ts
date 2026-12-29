import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import type { SourceView } from "./additions";
import type { SlashCommand } from "./types";

// What Mitt can use: skills, commands, agents, plugins and MCP servers,
// the person's own and one project's, with what may run. The daemon's
// `setup.*`, `mcp.*` and `permissions.*` methods answer in these shapes.

/** Whose it is: the person's own, everywhere, or one project's. */
export type Origin = "user" | "project";
export type Decision = "allow" | "ask" | "deny";

export interface Placed {
  /** Stable and unique in one answer: `skill/user/review`. */
  readonly id: string;
  /** As used: `review`, or `plugin:review` for a plugin's part. */
  readonly name: string;
  readonly description: string;
  readonly origin: Origin;
  /** The plugin it came with. */
  readonly plugin?: string;
  /** The kit it came with, by its id: it is there while that one is in use. */
  readonly kit?: string;
  /** The file that defines it, or a plugin's folder. */
  readonly path: string;
  readonly on: boolean;
  /** Where it was switched off: everywhere, or only in this project. */
  readonly offIn?: Origin;
  /** Mitt may rewrite or remove it. */
  readonly editable: boolean;
  /** Another of the same name wins. */
  readonly shadowed?: true;
  /** Where it was brought from, for a skill or a plugin that was. */
  readonly source?: SourceView;
}

export interface SkillView extends Placed {
  readonly argumentHint?: string;
  readonly byPerson: boolean;
  readonly byAgent: boolean;
}

export interface CommandView extends Placed {
  readonly argumentHint?: string;
}

export interface AgentView extends Placed {
  readonly tools?: ReadonlyArray<string>;
  readonly builtIn?: true;
}

export interface PluginView extends Placed {
  readonly version?: string;
  readonly author?: string;
  readonly has: { readonly skills: number; readonly commands: number; readonly agents: number; readonly hooks: number; readonly servers: number };
  readonly removable: boolean;
}

export interface HookView {
  readonly id: string;
  readonly event: string;
  readonly matcher?: string;
  readonly command: string;
  readonly origin: Origin;
  readonly plugin?: string;
  readonly kit?: string;
  readonly path: string;
  readonly allowed: boolean;
}

export interface ToolView {
  /** The server's name for it, without `mcp__server__`. */
  readonly name: string;
  readonly title?: string;
  readonly description: string;
  readonly readOnly: boolean;
  readonly destructive?: true;
  /** What happens when the agent calls it. */
  readonly decision: Decision;
  /** Who decided; absent for the default. */
  readonly set?: Origin;
}

/** Somebody the person is signed in as at a server. */
export interface AccountView {
  readonly id: string;
  /** What the person calls them, and what the agent chooses them by. */
  readonly name: string;
  readonly signedInAt: string;
  readonly state: "idle" | "connected" | "sign-in" | "failed";
  readonly problem?: string;
}

export interface ServerView extends Placed {
  readonly transport: "stdio" | "http";
  readonly command?: string;
  readonly args?: ReadonlyArray<string>;
  readonly cwd?: string;
  readonly url?: string;
  /** Names only: a value never leaves the daemon. */
  readonly env?: ReadonlyArray<string>;
  readonly headers?: ReadonlyArray<string>;
  /** Other plugins that bring the same server. */
  readonly alsoFrom?: ReadonlyArray<string>;
  /** false: the project's own, waiting for the person. */
  readonly allowed: boolean;
  readonly trustKey?: string;
  /** `lacking`: its definition leaves something to fill in. `sign-in`: it wants whoever uses it to sign in. */
  readonly state: "off" | "waiting" | "lacking" | "idle" | "connected" | "sign-in" | "failed";
  readonly problem?: string;
  /** The person can sign in to it, as often as they have accounts there. */
  readonly takesAccounts?: true;
  readonly accounts?: ReadonlyArray<AccountView>;
  /** Set for the whole server. */
  readonly decision?: Decision;
  /** Known once it has been connected. */
  readonly tools?: ReadonlyArray<ToolView>;
}

/** One an agent suggested, by the conversation it was in. */
export interface SuggestedServer {
  readonly threadId: string;
  readonly id: string;
  readonly name: string;
}

/** What it would add, and how that stands (mitt/src/setup/types.ts). */
export interface SuggestionView extends SuggestedServer {
  readonly title?: string;
  readonly about?: string;
  /** Who published it in the registry. Without it, the agent found the server itself. */
  readonly by?: string;
  /** What the agent wants it for. */
  readonly why?: string;
  readonly server: { readonly url: string } | { readonly command: string; readonly args: ReadonlyArray<string> };
  /** What only the person can fill in. */
  readonly asks: ReadonlyArray<{ readonly name: string; readonly about?: string; readonly optional?: true }>;
  /** For every project, or for `project` alone. */
  readonly everywhere: boolean;
  readonly project?: { readonly id: string; readonly name: string };
  /** `open` until the person decides; `added` while it still wants something of them; `done` once it has worked. */
  readonly state: "open" | "added" | "done" | "declined";
  /** Once it is added, unless it was taken out again. */
  readonly now?: ServerView;
}

export interface Setup {
  readonly projectId?: string;
  readonly root?: string;
  readonly skills: ReadonlyArray<SkillView>;
  readonly commands: ReadonlyArray<CommandView>;
  readonly agents: ReadonlyArray<AgentView>;
  readonly plugins: ReadonlyArray<PluginView>;
  readonly hooks: ReadonlyArray<HookView>;
  readonly servers: ReadonlyArray<ServerView>;
  /** Accounts at servers that aren't here (any more). */
  readonly unusedAccounts: ReadonlyArray<{ readonly id: string; readonly name: string; readonly url: string }>;
  readonly problems: ReadonlyArray<string>;
}

/** What the person writes themselves, one markdown file each. */
export type WrittenKind = "skill" | "command" | "agent";

/** An MCP server as the person gives it; `true` for a value keeps the one it has. */
export type ServerDefinition =
  | { readonly command: string; readonly args?: ReadonlyArray<string>; readonly env?: Readonly<Record<string, string | true>>; readonly cwd?: string }
  | { readonly url: string; readonly headers?: Readonly<Record<string, string | true>> };

export interface PermissionsView {
  readonly edit: { readonly decision: Decision; readonly set?: Origin };
  /** The person's rules, the project's mitt.json's, what "Always allow" added here, and the kit's, which count where no other does. */
  readonly commands: ReadonlyArray<{
    readonly pattern: string;
    readonly decision: Decision;
    readonly from: "user" | "mitt.json" | "here" | "kit";
    readonly removable: boolean;
    readonly waiting?: true;
  }>;
}

export interface FileMatch {
  readonly path: string;
  readonly kind: "file" | "folder";
}

export interface SetupState {
  /** Undefined until read, and from a daemon that doesn't have it yet. */
  readonly setup: Setup | undefined;
  readonly error: string | undefined;
  readonly reload: () => void;
  /** Shows what a change answered with, without reading it again. */
  readonly put: (setup: Setup) => void;
}

/** What Mitt can use in a project, or everywhere without one. `version` reads it again. */
export function useSetup(projectId: string | null, version?: unknown): SetupState {
  const [read, setRead] = useState<{ readonly of: string | null; readonly setup?: Setup; readonly error?: string }>({ of: null });
  const asked = useRef(0);
  const reload = useCallback(() => {
    const ask = ++asked.current;
    api.setup(projectId).then(
      (setup) => ask === asked.current && setRead({ of: projectId, setup }),
      (problem: unknown) => ask === asked.current && setRead({ of: projectId, error: problem instanceof Error ? problem.message : String(problem) }),
    );
  }, [projectId]);
  useEffect(reload, [reload, version]);
  const put = useCallback(
    (setup: Setup) => {
      // Plugins are added for every project, and the answer is about that: what it means here is read again.
      if ((setup.projectId ?? null) !== projectId) return reload();
      asked.current++;
      setRead({ of: projectId, setup });
    },
    [projectId, reload],
  );
  const mine = read.of === projectId ? read : undefined;
  return { setup: mine?.setup, error: mine?.error, reload, put };
}

/**
 * What `/name` runs: from the setup, or what the project says it offers when
 * the daemon is an older one. A session on another kit than the project's says
 * for itself what it has (`own`).
 */
export function slashCommands(setup: Setup | undefined, offered: ReadonlyArray<SlashCommand>, own?: ReadonlyArray<SlashCommand>): ReadonlyArray<SlashCommand> {
  if (own) return own;
  if (!setup) return offered;
  const usable = (item: Placed) => item.on && !item.shadowed;
  const plain = (item: SkillView | CommandView, kind: SlashCommand["kind"]): SlashCommand => ({
    name: item.name,
    description: item.description,
    kind,
    ...(item.argumentHint ? { argumentHint: item.argumentHint } : {}),
  });
  return [
    ...setup.commands.filter(usable).map((command) => plain(command, "command")),
    ...setup.skills.filter((skill) => usable(skill) && skill.byPerson).map((skill) => plain(skill, "skill")),
  ];
}

export const useSlashCommands: typeof slashCommands = (setup, offered, own) => useMemo(() => slashCommands(setup, offered, own), [setup, offered, own]);
