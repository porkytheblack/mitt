import { createContext, useContext, useMemo } from "react";
import type { AgentView } from "./setup";
import type { Known } from "./triggers";
import type { SlashCommand } from "./types";

// The names that mean something in a message here, so the words that use them
// can be marked, both while writing and in what was sent.

const NONE: Known = { commands: new Set(), agents: new Set() };

export const KnownNames = createContext<Known>(NONE);
export const useKnownNames = (): Known => useContext(KnownNames);

export function useKnown(commands: ReadonlyArray<SlashCommand>, agents: ReadonlyArray<AgentView>): Known {
  return useMemo(() => ({ commands: new Set(commands.map(({ name }) => name)), agents: new Set(agents.map(({ name }) => name)) }), [commands, agents]);
}
