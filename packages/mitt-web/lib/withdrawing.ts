import { createContext, useContext } from "react";

/** What can be done with a message that Mitt hasn't read yet, by its key. */
export interface Withdrawing {
  /** Takes it back into the box it is written in. */
  readonly edit: (key: string) => void;
  /** Takes it back for good. */
  readonly remove: (key: string) => void;
}

/** For the messages of the conversation inside it. */
export const WithdrawingHere = createContext<Withdrawing | null>(null);
export const useWithdrawing = (): Withdrawing | null => useContext(WithdrawingHere);
