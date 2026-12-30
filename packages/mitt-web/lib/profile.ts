// Which of the person's profiles the page is in. Each is a Mitt of its own,
// with its own daemon, agent and sessions, and has its pages under
// `/p/<id>/`; the first one's are where they always were. To go to another is
// to load its page: nothing of one is ever left on the page of another.

/** The profile there is from the start (mitt/src/state/profile.ts). */
export const FIRST_PROFILE = "default";

/** What an address begins with in a profile that isn't the first. The script in the layout goes by it too. */
export const IN_PROFILE = /^\/p\/([a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?)(?=\/|$)/;

export const profileOf = (path: string): string => IN_PROFILE.exec(path)?.[1] ?? FIRST_PROFILE;

/** The one this page is in, for as long as it is open. */
export const profileHere = (): string => (typeof window === "undefined" ? FIRST_PROFILE : profileOf(window.location?.pathname ?? "/"));

/** What goes before a path in a profile. */
export const baseOf = (id: string): string => (id === FIRST_PROFILE ? "" : `/p/${id}`);

/** Where a profile's daemon is reached. */
export const daemonBase = (id: string): string => (id === FIRST_PROFILE ? "/api/mitt" : `/api/p/${id}/mitt`);

/** What the browser keeps for one profile, under a name of its own. */
export const keptIn = (key: string, id = profileHere()): string => (id === FIRST_PROFILE ? key : `${key}@${id}`);

/** What each profile looks like, by its id, kept for the script in the layout: the page has its colour before it asks anyone. */
export const LOOKS_KEPT = "mitt:profiles";
/** Which way the page went when it left for another profile, for the one that opens. */
export const WENT = "mitt:went";
