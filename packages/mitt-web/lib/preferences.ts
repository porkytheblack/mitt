"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { curve, reducedMotion } from "./motion";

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
  /** Whether the system's notifications tell what happens while the page is out of sight. */
  alerts: { key: "mitt:alerts", attribute: "data-alerts", fallback: "off" },
} as const;

export function resolveTheme(theme: Theme): "light" | "dark" {
  if (theme !== "system") return theme;
  return typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

const onTheme = (changed: () => void) => {
  const watcher = new MutationObserver(changed);
  watcher.observe(document.documentElement, { attributeFilter: [PREFERENCES.theme.attribute] });
  return () => watcher.disconnect();
};

/** The theme on the page now, for what is painted by code rather than CSS. */
export const useShownTheme = (): "light" | "dark" =>
  useSyncExternalStore(onTheme, () => (document.documentElement.getAttribute(PREFERENCES.theme.attribute) === "dark" ? "dark" : "light"), () => "light");

/** Runs before React: applies the stored preferences to <html>. */
export const preferenceScript = `(function(){try{var d=document.documentElement,s=localStorage;
var t=s.getItem("${PREFERENCES.theme.key}")||"${PREFERENCES.theme.fallback}";
if(t==="system")t=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";
if(t!=="light"&&t!=="dark")t="${PREFERENCES.theme.fallback}";
d.setAttribute("data-theme",t);
d.setAttribute("data-sidebar",s.getItem("${PREFERENCES.sidebar.key}")||(innerWidth<820?"closed":"${PREFERENCES.sidebar.fallback}"));
d.setAttribute("data-zen",s.getItem("${PREFERENCES.zen.key}")||"${PREFERENCES.zen.fallback}");
d.setAttribute("data-mitt",s.getItem("${PREFERENCES.mitt.key}")||"${PREFERENCES.mitt.fallback}");
d.setAttribute("data-alerts",s.getItem("${PREFERENCES.alerts.key}")||"${PREFERENCES.alerts.fallback}");
var p=s.getItem("${PREFERENCES.panel.key}");if(!p||p==="open")p=innerWidth<1180?"closed":"${PREFERENCES.panel.fallback}";
d.setAttribute("data-panel",p);}catch(e){}})();`;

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

const PINNED = "mitt:pinned";

/** The sessions the person pinned to the top of the list, by id: kept in this browser only. */
export function usePinned(): [ReadonlySet<string>, (id: string) => void] {
  const [pinned, setPinned] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    const read = () => {
      try {
        const stored: unknown = JSON.parse(localStorage.getItem(PINNED) ?? "[]");
        setPinned(new Set(Array.isArray(stored) ? stored.filter((id): id is string => typeof id === "string") : []));
      } catch {
        setPinned(new Set());
      }
    };
    read();
    // Another tab pinned or unpinned one.
    const onStorage = (event: StorageEvent) => {
      if (event.key === PINNED) read();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const toggle = useCallback((id: string) => {
    setPinned((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      localStorage.setItem(PINNED, JSON.stringify([...next]));
      return next;
    });
  }, []);

  return [pinned, toggle];
}
