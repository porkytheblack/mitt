"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { HubStatus } from "@/lib/hub";
import { money, shortTokens } from "@/lib/models";
import type { SessionInfo } from "@/lib/types";
import { Ticker } from "../motion";
import { Gauge, SpendTray, type Context } from "../trays/SpendTray";
import { Icon } from "../ui/Icon";
import { Menu, type MenuItem } from "../ui/Menu";
import { useTray } from "../ui/Tray";

/** A session's title. Double-click it, or ask from a menu, to change it in place. */
function Title({ title, onRename, asked }: { title: string; onRename: ((title: string) => void) | undefined; asked: number }) {
  const [editing, setEditing] = useState(false);
  // Another session on screen ends an edit of the last one's title. Declared
  // before the request below, so renaming from the list (which also opens
  // that session) still starts editing.
  useEffect(() => setEditing(false), [title]);
  const last = useRef(asked);
  useEffect(() => {
    if (asked === last.current || !onRename) return;
    last.current = asked;
    setEditing(true);
  }, [asked, onRename]);

  if (!editing || !onRename) {
    return (
      <h1 className="title" key={title} onDoubleClick={() => onRename && setEditing(true)} title={onRename ? `${title} (double-click to rename)` : title}>
        {title}
      </h1>
    );
  }
  return (
    <input
      autoFocus
      className="title-input"
      defaultValue={title}
      aria-label="Session title"
      maxLength={120}
      onFocus={(event) => event.target.select()}
      onBlur={(event) => {
        setEditing(false);
        const value = event.target.value.trim();
        if (value && value !== title) onRename(value);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        if (event.key === "Escape") event.currentTarget.value = title;
        event.currentTarget.blur();
      }}
    />
  );
}

/** How full the context is and what the session has cost, in one pill that opens the rest. */
function Spend({ context, usage }: { context: Context | undefined; usage: SessionInfo["usage"] | undefined }) {
  const tray = useTray("spend");
  if (!context && !usage?.tokens) return null;
  const said = usage?.cost !== undefined ? money(usage.cost) : shortTokens(usage?.tokens || context?.tokens || 0);
  return (
    <>
      <button type="button" className="spend" data-tray="spend" aria-expanded={tray.open} aria-label={`What this session used: ${said}`} title="What this session used" onClick={(event) => (tray.open ? tray.close() : tray.show(event.currentTarget))}>
        {context ? <Gauge share={context.tokens / context.compactAt} /> : null}
        <Ticker>{said}</Ticker>
      </button>
      <SpendTray tray={tray} context={context} usage={usage} />
    </>
  );
}

export interface TopBarProps {
  /** The way to the agent, for while the sidebar is away. */
  readonly sides: ReactNode;
  /** Unset on home, whose own words are the heading. */
  readonly title: string | undefined;
  /** Unset where there is nothing to rename yet. */
  readonly onRename: ((title: string) => void) | undefined;
  /** The other agent that started it. */
  readonly driver: string | undefined;
  /** Changes when something else (the sidebar's menu) asks to rename. */
  readonly renameAsked: number;
  readonly menu: ReadonlyArray<MenuItem>;
  readonly context: Context | undefined;
  readonly usage: SessionInfo["usage"] | undefined;
  readonly hub: HubStatus;
  readonly onSidebar: () => void;
  /** Unset where there is no session to show details of. */
  readonly onPanel: (() => void) | undefined;
  readonly onPalette: () => void;
}

export function TopBar({ sides, title, driver, onRename, renameAsked, menu, context, usage, hub, onSidebar, onPanel, onPalette }: TopBarProps) {
  return (
    <header className="topbar" data-plain={title === undefined ? "" : undefined}>
      <button type="button" className="icon-button" onClick={onSidebar} title="Sessions (⌘B)" aria-label="Show or hide sessions">
        <Icon name="sidebar" />
      </button>
      {sides}
      {title !== undefined ? <Title title={title} onRename={onRename} asked={renameAsked} /> : null}
      {driver ? (
        <span className="pill from" title={`${driver} started this session and may write in it too`}>
          <Icon name="subagent" />
          <span>From {driver}</span>
        </span>
      ) : null}
      {menu.length ? <Menu label="Session actions" items={menu} width={250} /> : null}
      <span className="spacer" />
      {hub === "retrying" ? (
        <span className="pill" data-tone="sun" role="status">
          Reconnecting…
        </span>
      ) : null}
      <Spend context={context} usage={usage} />
      {onPanel ? (
        <button type="button" className="icon-button panel-button" onClick={onPanel} title="Session details (⌘.)" aria-label="Show or hide session details">
          <Icon name="panel" />
        </button>
      ) : null}
      <button type="button" className="icon-button" onClick={onPalette} aria-label="Commands" title="Commands and sessions (⌘K)">
        <Icon name="search" />
      </button>
    </header>
  );
}
