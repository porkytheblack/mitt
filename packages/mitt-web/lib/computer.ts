import { createContext, useContext } from "react";

/** The computer the page shows Mitt on, by its name in the person's config, when it isn't the one in front of them (`mitt web --remote`). */
export const Computer = createContext<string | undefined>(undefined);
export const useComputer = (): string | undefined => useContext(Computer);
