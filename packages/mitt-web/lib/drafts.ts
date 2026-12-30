// What the person began to write and didn't send, kept in this browser for
// each session, so moving between them (or a reload) loses nothing.

import { keptIn } from "./profile";

const KEY = keptIn("mitt:drafts");
const MOST = 40;

type Drafts = ReadonlyArray<readonly [place: string, text: string]>;

function read(): Drafts {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(kept) ? kept.filter((entry): entry is [string, string] => Array.isArray(entry) && entry.length === 2 && entry.every((part) => typeof part === "string")) : [];
  } catch {
    return [];
  }
}

export const draftOf = (place: string): string => read().find(([of]) => of === place)?.[1] ?? "";

/** What is written, with a text put back ahead of it. */
export const withBack = (written: string, back: string): string => (back && written.trim() ? `${back}\n\n${written}` : back || written);

/** Keeps a draft, or forgets it when there is nothing left of it. */
export function keepDraft(place: string, text: string): void {
  const others = read().filter(([of]) => of !== place);
  try {
    localStorage.setItem(KEY, JSON.stringify((text.trim() ? [[place, text] as const, ...others] : others).slice(0, MOST)));
  } catch {
    // Storage is full or off: the draft lasts as long as the page.
  }
}
