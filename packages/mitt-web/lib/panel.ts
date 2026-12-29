import { useCallback, useRef, useState } from "react";
import type { IconName, TileKind } from "@/components/ui/Icon";
import { useNarrow } from "./motion";
import { usePreference } from "./preferences";

// The session's panel, as a dock of apps: which there are, and what each one
// is about. One is open beside the thread, or none.

export const PANEL_APPS = ["changes", "results", "tasks", "where"] as const;
export type PanelApp = (typeof PANEL_APPS)[number];
/**
 * What is kept: the open app, or "closed". Until the person has chosen it is
 * "auto": closed, then open on the changes once the session has made some.
 */
export type PanelChoice = PanelApp | "closed" | "auto";

export const PANEL: Readonly<Record<PanelApp, { readonly label: string; readonly about: string; readonly kind: TileKind; readonly icon: IconName }>> = {
  changes: { label: "Changes", about: "Files this session changed", kind: "edit", icon: "pencil" },
  results: { label: "Results", about: "What was handed over", kind: "mitt", icon: "inbox" },
  tasks: { label: "Tasks", about: "What is running, and the way to stop it", kind: "shell", icon: "terminal" },
  where: { label: "Where", about: "The folder and branch it works in", kind: "quiet", icon: "machine" },
};

/** As wide as a phone, where the panel is a sheet over the thread (styles/panel.css). */
const SHEET = 820;

export interface PanelState {
  readonly app: PanelApp | undefined;
  readonly show: (app: PanelApp | undefined) => void;
  /** Closes it, or opens the app that was open last. */
  readonly toggle: () => void;
}

/**
 * Which app is open beside a session. The choice is kept, except on a phone:
 * there the sheet covers the thread, so it opens when asked for and is closed
 * again on the next session.
 */
export function usePanel(sessionId: string | null, changed: boolean): PanelState {
  const [kept, setKept] = usePreference<PanelChoice>("panel");
  const [sheet, setSheet] = useState<{ readonly sessionId: string | null; readonly app: PanelApp | undefined }>();
  const narrow = useNarrow(SHEET);
  const beside = kept === "auto" ? (changed ? "changes" : undefined) : PANEL_APPS.find((app) => app === kept);
  const over = sheet?.sessionId === sessionId ? sheet.app : undefined;
  const app = narrow ? over : beside;

  const last = useRef<PanelApp>("changes");
  if (app) last.current = app;
  const show = useCallback(
    (next: PanelApp | undefined) => (narrow ? setSheet({ sessionId, app: next }) : setKept(next ?? "closed")),
    [narrow, sessionId, setKept],
  );
  const toggle = useCallback(() => show(app ? undefined : last.current), [app, show]);
  return { app, show, toggle };
}
