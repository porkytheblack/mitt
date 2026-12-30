import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "./api";
import type { EventHub } from "./hub";
import type { Letter } from "./partner";
import { keptIn } from "./profile";
import type { TrustState } from "./types";

// What a project may run, or allow itself, once the person says so. They are
// asked in its sessions, and by their own agent when one of its sessions
// could use it.

const NOT_NOW = keptIn("mitt:not-now");
/** The most that is kept of what they said "not now" to. */
const MOST = 500;

const nameOf = (projectId: string, key: string): string => `${projectId} ${key}`;

export interface NotNow {
  readonly has: (projectId: string, key: string) => boolean;
  readonly add: (projectId: string, keys: ReadonlyArray<string>) => void;
}

/** What the person said "not now" to, on this browser. It isn't asked again unless it changes. */
export function useNotNow(): NotNow {
  const [names, setNames] = useState<ReadonlyArray<string>>([]);
  useEffect(() => {
    const read = () => setNames((localStorage.getItem(NOT_NOW) ?? "").split("\n").filter(Boolean));
    read();
    window.addEventListener("storage", read);
    return () => window.removeEventListener("storage", read);
  }, []);
  return useMemo(() => {
    const known = new Set(names);
    return {
      has: (projectId, key) => known.has(nameOf(projectId, key)),
      add: (projectId, keys) => {
        const next = [...new Set([...names, ...keys.map((key) => nameOf(projectId, key))])].slice(-MOST);
        localStorage.setItem(NOT_NOW, next.join("\n"));
        setNames(next);
      },
    };
  }, [names]);
}

/** Runs `then` whenever something is wanted or allowed in one of the projects. */
export const onTrustChanged = (hub: EventHub, isOne: (projectId: string) => boolean, then: (projectId: string) => void): (() => void) =>
  hub.subscribe(({ type, data }) => {
    if (type === "trust.changed" && typeof data.agentId === "string" && isOne(data.agentId)) then(data.agentId);
  });

/** What the agent's messages ask the person to allow: each under the last message it came with, by that message's key. */
export function wantedIn(letters: ReadonlyArray<Letter>): Map<string, { readonly projectId: string; readonly keys: ReadonlyArray<string> }> {
  const asked = new Set<string>();
  const found = new Map<string, { readonly projectId: string; readonly keys: ReadonlyArray<string> }>();
  for (const letter of letters.toReversed()) {
    if (letter.kind !== "sent" || !letter.session) continue;
    const { projectId } = letter.session;
    const keys = letter.untrusted.filter((key) => !asked.has(nameOf(projectId, key)));
    if (keys.length) found.set(letter.key, { projectId, keys });
    for (const key of keys) asked.add(nameOf(projectId, key));
  }
  return found;
}

export interface LetterTrust {
  /** What a message still asks for, by its key. */
  readonly of: (letter: Letter) => ReadonlyArray<TrustState>;
  readonly allow: (projectId: string, keys: ReadonlyArray<string>) => Promise<void>;
  readonly dismiss: (projectId: string, keys: ReadonlyArray<string>) => void;
}

const NONE: ReadonlyArray<TrustState> = [];

/** What the agent's messages ask to be allowed, as it stands now. */
export function useLetterTrust(letters: ReadonlyArray<Letter>, hub: EventHub, notNow: NotNow): LetterTrust {
  const wanted = useMemo(() => wantedIn(letters), [letters]);
  const [trust, setTrust] = useState<ReadonlyMap<string, ReadonlyArray<TrustState>>>(new Map());
  const put = useCallback((projectId: string, items: ReadonlyArray<TrustState>) => setTrust((map) => new Map(map).set(projectId, items)), []);
  // One text, so that another message doesn't have all of them read again.
  const projects = [...new Set([...wanted.values()].map(({ projectId }) => projectId))].sort().join(" ");
  useEffect(() => {
    if (!projects) return;
    const all = projects.split(" ");
    // A project that is gone asks for nothing.
    const read = (id: string) => void api.trust(id).then((items) => put(id, items), () => put(id, []));
    all.forEach(read);
    const offs = [onTrustChanged(hub, (id) => all.includes(id), read), hub.onReset(() => all.forEach(read))];
    return () => offs.forEach((off) => off());
  }, [projects, hub, put]);

  const waiting = useMemo(
    () =>
      new Map(
        [...wanted].flatMap(([letter, { projectId, keys }]) => {
          const left = (trust.get(projectId) ?? []).filter(({ key, allowed }) => !allowed && keys.includes(key) && !notNow.has(projectId, key));
          return left.length ? [[letter, left] as const] : [];
        }),
      ),
    [wanted, trust, notNow],
  );
  return {
    of: useCallback((letter) => waiting.get(letter.key) ?? NONE, [waiting]),
    allow: useCallback(async (projectId, keys) => put(projectId, await api.allow(projectId, keys)), [put]),
    dismiss: notNow.add,
  };
}
