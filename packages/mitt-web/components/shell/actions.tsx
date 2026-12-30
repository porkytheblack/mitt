"use client";

import { useMemo } from "react";
import { doingIn, type ProfilesHere } from "@/lib/profiles";
import type { Section } from "@/lib/routes";
import type { PageAction } from "@/lib/suggestions";
import { nextMode, type ListedSession, type Mode } from "@/lib/types";
import { Icon, NameTile } from "../ui/Icon";
import type { Command } from "./Palette";
import { ProfileFace } from "./Profiles";

// What the page can do, written once: the composer offers these by `/name`,
// the palette by what they do.

const MODE_ACTIONS: Readonly<Record<Mode, { readonly about: string; readonly icon: PageAction["icon"] }>> = {
  plan: { about: "Read and plan, change nothing", icon: "book" },
  build: { about: "Make changes, asking before what can't be checked", icon: "pencil" },
  auto: { about: "Work through it, with a reviewer answering approvals", icon: "bolt" },
};

export interface Does {
  readonly mode: Mode;
  readonly setMode: (mode: Mode) => void;
  readonly newSession: () => void;
  /** Where the daemon has the person's own agent. */
  readonly agent: (() => void) | undefined;
  readonly newConversation: (() => void) | undefined;
  /** Where the daemon can hold one. */
  readonly call: (() => void) | undefined;
  readonly chooseModel: () => void;
  /** Where the daemon has kits. */
  readonly chooseKit: (() => void) | undefined;
  /** Before a session begins: it stays where it began. */
  readonly choosePlace: (() => void) | undefined;
  readonly settings: (section: Section) => void;
  /** Where the daemon keeps what is handed back. */
  readonly expect: (() => void) | undefined;
  readonly help: () => void;
  readonly turnTheme: () => void;
  readonly toggleSidebar: () => void;
  readonly toggleZen: () => void;
  /** The whole screen given to a scene. */
  readonly saver: () => void;
  readonly zen: boolean;
  /** These need a session, or something in it. */
  readonly stop: (() => void) | undefined;
  readonly undo: (() => void) | undefined;
  readonly rename: (() => void) | undefined;
  readonly archive: (() => void) | undefined;
  /** Whether the session on screen was put away. */
  readonly archived: boolean;
  readonly cost: (() => void) | undefined;
  readonly togglePanel: (() => void) | undefined;
}

export function usePageActions(does: Does): ReadonlyArray<PageAction> {
  const { mode, setMode, newSession, agent, newConversation, call, chooseModel, chooseKit, choosePlace, settings, expect, help, turnTheme, toggleSidebar, toggleZen, saver, zen, stop, undo, rename, archive, archived, cost, togglePanel } = does;
  return useMemo(() => {
    const only = (run: (() => void) | undefined, action: Omit<PageAction, "run">): PageAction[] => (run ? [{ ...action, run }] : []);
    const modes = (["plan", "build", "auto"] as const)
      .filter((value) => value !== mode)
      .map((value): PageAction => ({ name: value, ...MODE_ACTIONS[value], ...(value === nextMode(mode) ? { keys: "⇧⇥" } : {}), run: () => setMode(value) }));
    return [
      ...only(stop, { name: "stop", about: "Stop the work", icon: "stop", keys: "esc" }),
      { name: "new", about: "Start a new session", icon: "plus", keys: "⌘⇧O", run: newSession },
      ...only(agent, { name: "agent", about: "Go to your own agent", icon: "hand" }),
      ...only(newConversation, { name: "conversation", about: "Start a new conversation with your agent", icon: "plus", quiet: true }),
      ...only(call, { name: "call", about: "Talk with your agent", icon: "call", keys: "⌘⇧K" }),
      ...modes,
      { name: "model", about: "Change the model, or how hard it thinks", icon: "spark", run: chooseModel },
      ...only(chooseKit, { name: "kit", about: "Set Mitt up for another kind of work", icon: "box" }),
      ...only(choosePlace, { name: "where", about: "Choose where Mitt works: here, a worktree, a sandbox", icon: "sandbox" }),
      ...only(expect, { name: "expect", about: "Say what to hand back", icon: "inbox" }),
      ...only(undo, { name: "undo", about: "Put back what the last turn changed", icon: "undo" }),
      ...only(cost, { name: "cost", about: "See what this session used", icon: "layers" }),
      ...only(rename, { name: "rename", about: "Rename this session", icon: "pencil" }),
      ...only(archive, { name: "archive", about: archived ? "Take this session out of the archive" : "Put this session away", icon: "box" }),
      { name: "mcp", about: "MCP servers and what their tools may do", icon: "plug", run: () => settings("servers") },
      { name: "skills", about: "Skills, commands and agents", icon: "book", run: () => settings("skills") },
      { name: "plugins", about: "Plugins and their hooks", icon: "puzzle", run: () => settings("plugins") },
      { name: "permissions", about: "What runs without asking", icon: "shield", run: () => settings("permissions") },
      { name: "settings", about: "Models, keys and everything else", icon: "sliders", keys: "⌘,", run: () => settings("model") },
      { name: "help", about: "See the keys", icon: "bell", run: help },
      { name: "theme", about: "Day or night", icon: "sun", run: turnTheme },
      { name: "saver", about: "Watch a scene while Mitt works", icon: "film", run: saver },
      { name: "zen", about: zen ? "Leave zen: show everything again" : "Zen: only the thread", icon: "globe", keys: "⌘\\", quiet: true, run: toggleZen },
      { name: "sidebar", about: "Show or hide sessions", icon: "sidebar", keys: "⌘B", quiet: true, run: toggleSidebar },
      ...only(togglePanel, { name: "details", about: "Show or hide session details", icon: "panel", keys: "⌘.", quiet: true }),
    ];
  }, [mode, setMode, newSession, agent, newConversation, call, chooseModel, chooseKit, choosePlace, settings, expect, help, turnTheme, toggleSidebar, toggleZen, saver, zen, stop, undo, rename, archive, archived, cost, togglePanel]);
}

/** Those that have nothing to do with the session under the agent's chat. */
const BESIDE_SESSIONS: ReadonlySet<string> = new Set(["conversation", "call", "settings", "help", "theme", "saver", "zen"]);
export const inLetters = (actions: ReadonlyArray<PageAction>): ReadonlyArray<PageAction> => actions.filter(({ name }) => BESIDE_SESSIONS.has(name));

const OF_SETTINGS: ReadonlySet<string> = new Set(["mcp", "skills", "plugins", "permissions", "settings"]);

/** The palette's list: the page's actions, every session, and the other profiles. */
export function usePalette(actions: ReadonlyArray<PageAction>, sessions: ReadonlyArray<ListedSession> | undefined, onOpen: (session: ListedSession) => void, profiles: ProfilesHere | undefined, onNewProfile: () => void): ReadonlyArray<Command> {
  return useMemo(() => {
    const command = (group: Command["group"]) => (action: PageAction): Command => ({
      id: action.name,
      label: action.about,
      detail: action.quiet ? undefined : `/${action.name}`,
      ...(action.keys ? { hint: action.keys } : {}),
      group,
      mark: <Icon name={action.icon} />,
      run: action.run,
    });
    return [
      ...actions.filter((action) => !OF_SETTINGS.has(action.name)).map(command("Actions")),
      ...(sessions ?? []).map(
        (session): Command => ({
          id: `s:${session.id}`,
          label: session.title || "Untitled session",
          detail: session.instance.name,
          group: "Sessions",
          mark: <NameTile name={session.instance.name} size="small" />,
          run: () => onOpen(session),
        }),
      ),
      ...(profiles
        ? [
            ...profiles.profiles.flatMap((profile, index): Command[] =>
              profile.id === profiles.here.id
                ? []
                : [{ id: `p:${profile.id}`, label: `Go to ${profile.name}`, detail: doingIn(profile), ...(index < 9 ? { hint: `⌃⇧${index + 1}` } : {}), group: "Profiles", mark: <ProfileFace profile={profile} />, run: () => profiles.go(profile.id) }],
            ),
            { id: "new-profile", label: "Make a new profile", group: "Profiles", mark: <Icon name="plus" />, run: onNewProfile } as const,
          ]
        : []),
      ...actions.filter((action) => OF_SETTINGS.has(action.name)).map(command("Settings")),
    ];
  }, [actions, sessions, onOpen, profiles, onNewProfile]);
}
