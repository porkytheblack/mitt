import { isLoopbackHost } from "mitt-daemon/hosts";
import { z } from "zod";

/*
 * Mitt on other computers, as the person's config names it: what
 * `--remote <name>` and a driver's client reach. Whoever holds a daemon's
 * token can do there what the person can, so a token goes nowhere but to the
 * address it was given for, and is never handed back to a client.
 */

const A_NAME = "A remote's name is a letter, then letters, digits and dashes, at most 40 in all.";

/** What names a remote after `--remote`. */
export const RemoteName = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/i, A_NAME);

/** Of a name that isn't one, Zod would only say that a key is invalid. */
const byName: z.core.$ZodRecordParams = { error: ({ code }) => (code === "invalid_key" ? A_NAME : undefined) };

const ADDRESS = "A remote's address begins with https:// or http://, such as https://sandbox.example.com";

/**
 * An address as Mitt keeps it: scheme, host and port, and the path its
 * daemon is served under, if it has one. What isn't one is refused without
 * repeating it: a token may have been put there by mistake.
 */
export function remoteAddress(given: string): string {
  const url = URL.canParse(given.trim()) ? new URL(given.trim()) : undefined;
  if (url?.protocol !== "https:" && url?.protocol !== "http:") throw new Error(`${ADDRESS}.`);
  if (url.username || url.password) throw new Error(`${ADDRESS}, without a name or password in it: the token has a field of its own.`);
  if (url.search || url.hash) throw new Error(`${ADDRESS}, without anything after a ? or #.`);
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

const Address = z.string().transform((given, context) => {
  try {
    return remoteAddress(given);
  } catch (error) {
    context.addIssue({ code: "custom", message: (error as Error).message });
    return z.NEVER;
  }
});

/** One remote, as the config has it. */
export const RemoteSettings = z.object({
  /** Where its daemon answers. Behind something that serves it under a path, with that path. */
  url: Address,
  /** Its token: `server.token` in the config there. */
  token: z.string().min(1).optional(),
  /** Whether another agent that drives it from here may answer what would ask the person. */
  approve: z.boolean().optional(),
}).strict();
export type RemoteSettings = z.infer<typeof RemoteSettings>;

export const Remotes = z.record(RemoteName, RemoteSettings, byName);
export type Remotes = z.infer<typeof Remotes>;

/** A change to the remotes, by name: `null` forgets one. */
export const RemoteChanges = z.record(RemoteName, RemoteSettings.nullable(), byName);

/** One as a client may see it: whether it has a token, never the token. */
export interface RemoteView {
  readonly name: string;
  readonly url: string;
  readonly tokenSet: boolean;
  readonly approve: boolean;
}

export const remoteViews = (remotes: Remotes = {}): RemoteView[] =>
  Object.entries(remotes).map(([name, { url, token, approve }]) => ({ name, url, tokenSet: token !== undefined, approve: approve === true }));

/** The remotes with a client's changes made. */
export function changedRemotes(remotes: Remotes = {}, changes: z.infer<typeof RemoteChanges>): Remotes {
  const next = { ...remotes };
  for (const [name, change] of Object.entries(changes)) {
    if (change === null) delete next[name];
    else next[name] = changedRemote(name, Object.hasOwn(remotes, name) ? remotes[name] : undefined, change);
  }
  return next;
}

/**
 * A remote set anew. What isn't said stays as it is while the address leads
 * to the same place; anywhere else is another remote, which has neither the
 * token nor the trust of the old one.
 */
function changedRemote(name: string, kept: RemoteSettings | undefined, change: RemoteSettings): RemoteSettings {
  const same = kept !== undefined && new URL(kept.url).origin === new URL(change.url).origin;
  const next = same ? { ...kept, ...change } : change;
  if (next.token !== undefined) return next;
  throw new Error(kept ? `The address of ${name} leads elsewhere now, and its token isn't sent there: give the token of the daemon at ${change.url}.` : `Give the token of the daemon at ${change.url}.`);
}

/** Whether the token would travel for anyone on the way to read. */
export function isExposed(address: string): boolean {
  const { protocol, hostname } = new URL(address);
  return protocol === "http:" && !isLoopbackHost(hostname.replace(/^\[|\]$/g, "")) && !hostname.endsWith(".localhost");
}

/** The remote of this name, or an error that says which there are. */
export function remoteNamed(remotes: Remotes = {}, name: string): RemoteSettings {
  if (Object.hasOwn(remotes, name)) return remotes[name]!;
  const names = Object.keys(remotes);
  throw new Error(`Your config has no remote called ${JSON.stringify(name)}. ${names.length ? `It has ${names.join(", ")}.` : 'Add it under "remotes": { "<name>": { "url", "token" } }.'}`);
}
