import { keptIn } from "./profile";
import type { ServerView } from "./setup";
import type { NamedAccount } from "./sign-in";

// A sign-in the person left the page for, to go on with once they are back.
// It is kept for this tab alone: a service brings back the one that left.

const KEY = keptIn("mitt:sign-in");

export interface LeftSignIn {
  /** The part of the page it was begun in, for each hears of its own only. */
  readonly place: string;
  readonly server: Pick<ServerView, "id" | "name">;
  /** The account that signs in again. */
  readonly account?: NamedAccount;
  readonly id: string;
  readonly url: string;
  readonly byOwnApp: boolean;
}

export function keepSignIn(left: LeftSignIn): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(left));
  } catch {
    // Storage is full or off: they are back on the page, and it shows the account once it asks the daemon.
  }
}

export function signInLeftAt(place: string): LeftSignIn | undefined {
  try {
    const left = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as LeftSignIn | null;
    return left?.place === place ? left : undefined;
  } catch {
    return undefined;
  }
}

/** Forgets it, unless another one was begun since. */
export function forgetSignIn({ id, place }: LeftSignIn): void {
  if (signInLeftAt(place)?.id === id) sessionStorage.removeItem(KEY);
}
