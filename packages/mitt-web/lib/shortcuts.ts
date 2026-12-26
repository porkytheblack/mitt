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
      const run =
        command && key === "k" ? does.palette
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
