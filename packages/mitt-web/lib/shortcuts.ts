import { useEffect, useRef } from "react";
import { anythingOpen } from "./motion";

/** What the page's keys do. ⌘ is Ctrl where there is no ⌘. */
export interface Shortcuts {
  readonly palette: () => void;
  readonly sidebar: () => void;
  readonly zen: () => void;
  readonly panel: () => void;
  readonly settings: () => void;
  readonly newSession: () => void;
  /** Calls the person's own agent, or goes to the call they are on. */
  readonly call: (() => void) | undefined;
  /** ⌃⇧1 to ⌃⇧9: the first, the second… of the profiles. */
  readonly profile: (index: number) => void;
  /** `?` outside any box: what the keys are. */
  readonly help: () => void;
  /** Escape with nothing open. Undefined when it has nothing to do. */
  readonly escape: (() => void) | undefined;
  /** A letter typed outside any box: into the composer. */
  readonly write: () => void;
}

const inBox = (target: EventTarget | null) =>
  target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || (target instanceof HTMLElement && target.isContentEditable);

export function useShortcuts(shortcuts: Shortcuts): void {
  const latest = useRef(shortcuts);
  latest.current = shortcuts;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const does = latest.current;
      const command = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();
      // By the key itself: with shift down its character differs from one layout to the next.
      const digit = event.ctrlKey && event.shiftKey && !event.metaKey && !event.altKey ? /^Digit([1-9])$/.exec(event.code)?.[1] : undefined;
      if (digit) {
        event.preventDefault();
        return does.profile(Number(digit) - 1);
      }
      const run =
        command && event.shiftKey && key === "k" && does.call ? does.call
        : command && key === "k" ? does.palette
        : command && key === "b" ? does.sidebar
        : command && key === "\\" ? does.zen
        : command && key === "." ? does.panel
        : command && key === "," ? does.settings
        : command && event.shiftKey && key === "o" ? does.newSession
        : event.key === "Escape" && !anythingOpen() ? does.escape
        : command || inBox(event.target) || anythingOpen() ? undefined
        : key === "?" ? does.help
        : key === "/" || key === "@" ? does.write
        : undefined;
      if (!run) return;
      // `/` and `@` go on to the composer, which has the focus by then.
      if (run !== does.write) event.preventDefault();
      run();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
