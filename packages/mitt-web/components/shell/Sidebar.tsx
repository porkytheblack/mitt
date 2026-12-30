"use client";

import type { ReactNode } from "react";
import { useComputer } from "@/lib/computer";
import type { HubStatus } from "@/lib/hub";
import type { Theme } from "@/lib/preferences";
import type { DaemonInfo } from "@/lib/types";
import { MittMark } from "../mitt/Mitt";
import { Segmented } from "../motion";
import { Icon } from "../ui/Icon";

/** The daemon behind the page, as a dot and a word. */
function DaemonStatus({ daemon, hub, onOpen }: { daemon: DaemonInfo | undefined; hub: HubStatus; onOpen: () => void }) {
  const lost = hub === "retrying";
  return (
    <button
      type="button"
      className="daemon"
      onClick={onOpen}
      title={daemon ? `Process ${daemon.pid}, running since ${new Date(daemon.startedAt).toLocaleString()}` : undefined}
    >
      <span className="dot" data-tone={lost ? "sun" : daemon ? "ok" : undefined} aria-hidden />
      {lost ? "Reconnecting…" : daemon ? "Daemon running" : "Daemon"}
    </button>
  );
}

/** Where there is no agent to go to, the name leads home. */
export const Wordmark = ({ onHome }: { onHome: () => void }) => (
  <button type="button" className="wordmark" onClick={onHome} title="Home">
    <MittMark />
    Mitt
  </button>
);

const THEMES = [
  { value: "light", label: <Icon name="sun" />, title: "Light" },
  { value: "dark", label: <Icon name="moon" />, title: "Dark" },
  { value: "system", label: "Auto", title: "Follow the system" },
] as const;

export interface SidebarProps {
  /** The way between the agent and the sessions. */
  readonly head: ReactNode;
  /** The sessions of the side the person is on. */
  readonly children: ReactNode;
  /** The way to the person's other profiles, where there can be any. */
  readonly profiles: ReactNode;
  readonly daemon: DaemonInfo | undefined;
  readonly hub: HubStatus;
  readonly theme: Theme;
  readonly onTheme: (theme: Theme) => void;
  readonly onSettings: () => void;
  readonly onDaemon: () => void;
}

/** The left column: the two sides of the page, the sessions of the one that is open, and the settings. */
export function Sidebar({ head, children, profiles, daemon, hub, theme, onTheme, onSettings, onDaemon }: SidebarProps) {
  const computer = useComputer();
  return (
    <>
      <div className="side-head">{head}</div>
      {computer ? (
        <span className="pill computer" data-tone="blue" title={`This page shows Mitt on ${computer}, not on the computer in front of you`}>
          {computer}
        </span>
      ) : null}
      {children}
      <div className="side-foot">
        <button type="button" className="side-action" onClick={onSettings} title="Settings (⌘,)">
          <Icon name="sliders" />
          Settings
        </button>
        {profiles}
        <div className="side-low">
          <DaemonStatus daemon={daemon} hub={hub} onOpen={onDaemon} />
          <Segmented segments={THEMES} value={theme} onChange={onTheme} label="Appearance" className="themes" />
        </div>
      </div>
    </>
  );
}
