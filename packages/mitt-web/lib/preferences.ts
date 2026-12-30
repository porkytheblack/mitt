"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { gloveOf, type Glove } from "./mitt/gloves";
import { curve, reducedMotion } from "./motion";
import { FIRST_PROFILE, IN_PROFILE, LOOKS_KEPT, WENT, keptIn } from "./profile";

// Layout preferences live in localStorage and on <html> as data attributes,
// set before first paint by the script in the layout, so the page never
// flashes the wrong theme or layout.

/** Light is the default; the old Dusk and Daylight looks were kept under another key, so they don't carry over. */
export type Theme = "light" | "dark" | "system";

export const PREFERENCES = {
  theme: { key: "mitt:appearance", attribute: "data-theme", fallback: "light" },
  sidebar: { key: "mitt:sidebar", attribute: "data-sidebar", fallback: "open" },
  zen: { key: "mitt:zen", attribute: "data-zen", fallback: "off" },
  /** The open app in the session's panel on the right, "closed", or "auto": see PanelChoice. */
  panel: { key: "mitt:panel", attribute: "data-panel", fallback: "auto" },
  /** Whether the glove is about. */
  mitt: { key: "mitt:mitt", attribute: "data-mitt", fallback: "on" },
  /** Which glove it is: see lib/mitt/gloves.ts. */
  glove: { key: "mitt:glove", attribute: "data-glove", fallback: "mitt" },
  /** Whether the system's notifications tell what happens while the page is out of sight. */
  alerts: { key: "mitt:alerts", attribute: "data-alerts", fallback: "off" },
  /** After how many minutes a saver comes on by itself, which one, and when it plays: see lib/savers. */
  saver: { key: "mitt:saver", attribute: "data-saver", fallback: "1" },
  scene: { key: "mitt:scene", attribute: "data-scene", fallback: "any" },
  music: { key: "mitt:music", attribute: "data-music", fallback: "asked" },
} as const;

export function resolveTheme(theme: Theme): "light" | "dark" {
  if (theme !== "system") return theme;
  return typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

const onAttribute = (attribute: string) => (changed: () => void) => {
  const watcher = new MutationObserver(changed);
  watcher.observe(document.documentElement, { attributeFilter: [attribute] });
  return () => watcher.disconnect();
};
const onTheme = onAttribute(PREFERENCES.theme.attribute);
const onGlove = onAttribute(PREFERENCES.glove.attribute);

/** The theme on the page now, for what is painted by code rather than CSS. */
export const useShownTheme = (): "light" | "dark" =>
  useSyncExternalStore(onTheme, () => (document.documentElement.getAttribute(PREFERENCES.theme.attribute) === "dark" ? "dark" : "light"), () => "light");

/** What is chosen now, for what asks only now and then. */
export const preferenceNow = (name: keyof typeof PREFERENCES): string => document.documentElement.getAttribute(PREFERENCES[name].attribute) ?? PREFERENCES[name].fallback;

/** The glove chosen for this browser, which a profile without one of its own wears. */
export function glovesHere(): Glove {
  try {
    return gloveOf(localStorage.getItem(PREFERENCES.glove.key) ?? undefined);
  } catch {
    return gloveOf(undefined);
  }
}

/** The glove on the page: the profile's, or the one chosen for this browser. */
export const gloveNow = (): Glove => gloveOf(document.documentElement.getAttribute(PREFERENCES.glove.attribute));
export const useGlove = (): Glove => useSyncExternalStore(onGlove, gloveNow, () => gloveOf(undefined));

/** Runs before React: applies the stored preferences to <html>. */
export const preferenceScript = `(function(){try{var d=document.documentElement,s=localStorage;
var t=s.getItem("${PREFERENCES.theme.key}")||"${PREFERENCES.theme.fallback}";
if(t==="system")t=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";
if(t!=="light"&&t!=="dark")t="${PREFERENCES.theme.fallback}";
d.setAttribute("data-theme",t);
d.setAttribute("data-sidebar",s.getItem("${PREFERENCES.sidebar.key}")||(innerWidth<820?"closed":"${PREFERENCES.sidebar.fallback}"));
d.setAttribute("data-zen",s.getItem("${PREFERENCES.zen.key}")||"${PREFERENCES.zen.fallback}");
d.setAttribute("data-mitt",s.getItem("${PREFERENCES.mitt.key}")||"${PREFERENCES.mitt.fallback}");
var m=${IN_PROFILE}.exec(location.pathname),l={};try{l=JSON.parse(s.getItem("${LOOKS_KEPT}"))[m?m[1]:"${FIRST_PROFILE}"]||l}catch(e){}
d.setAttribute("data-profile",l.color||"plain");
d.setAttribute("data-glove",l.glove||s.getItem("${PREFERENCES.glove.key}")||"${PREFERENCES.glove.fallback}");
d.setAttribute("data-alerts",s.getItem("${PREFERENCES.alerts.key}")||"${PREFERENCES.alerts.fallback}");
d.setAttribute("data-saver",s.getItem("${PREFERENCES.saver.key}")||"${PREFERENCES.saver.fallback}");
d.setAttribute("data-scene",s.getItem("${PREFERENCES.scene.key}")||"${PREFERENCES.scene.fallback}");
d.setAttribute("data-music",s.getItem("${PREFERENCES.music.key}")||"${PREFERENCES.music.fallback}");
var p=s.getItem("${PREFERENCES.panel.key}");if(!p||p==="open")p=innerWidth<1180?"closed":"${PREFERENCES.panel.fallback}";
d.setAttribute("data-panel",p);
addEventListener("pagereveal",function(e){var v=e.viewTransition;if(!v)return;var k=sessionStorage,w=k.getItem("${WENT}");k.removeItem("${WENT}");
if(!w||matchMedia("(prefers-reduced-motion: reduce)").matches)return v.skipTransition();
var o=function(){d.removeAttribute("data-went")};d.setAttribute("data-went",w);v.finished.then(o,o)});}catch(e){}})();`;

function apply(name: keyof typeof PREFERENCES, value: string): void {
  const attribute = PREFERENCES[name].attribute;
  document.documentElement.setAttribute(attribute, name === "theme" ? resolveTheme(value as Theme) : value);
}

export function usePreference<T extends string>(name: keyof typeof PREFERENCES): [T, (next: T | ((previous: T) => T)) => void] {
  const { key, fallback } = PREFERENCES[name];
  const [value, setValue] = useState<T>(fallback as T);

  useEffect(() => {
    // The theme on the page is the resolved one; the rest are as they were kept.
    const kept = name === "theme" ? localStorage.getItem(key) : document.documentElement.getAttribute(PREFERENCES[name].attribute);
    if (kept) setValue(kept as T);
  }, [key, name]);

  useEffect(() => {
    if (name !== "theme" || value !== "system") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const follow = () => apply("theme", "system");
    media.addEventListener("change", follow);
    return () => media.removeEventListener("change", follow);
  }, [name, value]);

  const update = useCallback(
    (next: T | ((previous: T) => T)) => {
      setValue((previous) => {
        const resolved = typeof next === "function" ? (next as (previous: T) => T)(previous) : next;
        localStorage.setItem(key, resolved);
        apply(name, resolved);
        return resolved;
      });
    },
    [key, name],
  );

  return [value, update];
}

/**
 * Changes the theme with the new one opening in a circle from a point, such
 * as the sun that was pressed. Where the browser can't, it just changes.
 */
export function openTheme(change: () => void, from: { readonly x: number; readonly y: number }): void {
  if (!document.startViewTransition || reducedMotion()) return change();
  const reach = Math.hypot(Math.max(from.x, window.innerWidth - from.x), Math.max(from.y, window.innerHeight - from.y));
  const transition = document.startViewTransition(() => flushSync(change));
  transition.ready.then(
    () => {
      document.documentElement.animate(
        { clipPath: [`circle(0 at ${from.x}px ${from.y}px)`, `circle(${reach}px at ${from.x}px ${from.y}px)`] },
        { duration: 720, easing: curve("glide"), pseudoElement: "::view-transition-new(root)" },
      );
    },
    () => undefined,
  );
}

const NONE: ReadonlySet<string> = new Set();

/** Words the page remembers for the person, in this browser only. Undefined until they are read. */
function useKept(key: string): [ReadonlySet<string> | undefined, (change: (kept: Set<string>) => void) => void] {
  const [kept, setKept] = useState<ReadonlySet<string>>();

  useEffect(() => {
    const read = () => {
      try {
        const stored: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
        setKept(new Set(Array.isArray(stored) ? stored.filter((word): word is string => typeof word === "string") : []));
      } catch {
        setKept(new Set());
      }
    };
    read();
    // Another tab changed them.
    const onStorage = (event: StorageEvent) => {
      if (event.key === key) read();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [key]);

  const change = useCallback(
    (make: (kept: Set<string>) => void) =>
      setKept((current) => {
        const next = new Set(current);
        make(next);
        localStorage.setItem(key, JSON.stringify([...next]));
        return next;
      }),
    [key],
  );

  return [kept, change];
}

/** The sessions the person pinned to the top of the list, by id. */
export function usePinned(): [ReadonlySet<string>, (id: string) => void] {
  const [pinned, change] = useKept(keptIn("mitt:pinned"));
  const toggle = useCallback((id: string) => change((kept) => void (kept.delete(id) || kept.add(id))), [change]);
  return [pinned ?? NONE, toggle];
}

/** Of these, the ones the person hasn't put away, and what puts them away. */
export function useNotPutAway(words: ReadonlyArray<string>): [ReadonlyArray<string>, () => void] {
  const [away, change] = useKept("mitt:put-away");
  return [away ? words.filter((word) => !away.has(word)) : [], () => change((kept) => words.forEach((word) => kept.add(word)))];
}
