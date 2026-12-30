"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useDismiss, usePresence } from "@/lib/motion";
import { Mitt } from "../mitt/Mitt";
import { Icon } from "../ui/Icon";

export interface Command {
  readonly id: string;
  readonly label: string;
  readonly hint?: string;
  readonly group: "Actions" | "Sessions" | "Profiles" | "Settings";
  readonly mark: ReactNode;
  /** Small, after the label: a session's project. */
  readonly detail?: string | undefined;
  readonly run: () => void;
}

/** Sessions listed before something is typed: the rest are found by typing. */
const SESSIONS_AT_FIRST = 6;

function Commands({ commands, onClose }: { commands: ReadonlyArray<Command>; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const ground = useRef<HTMLSpanElement>(null);
  const matches = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      let sessions = 0;
      return commands.filter((command) => command.group !== "Sessions" || sessions++ < SESSIONS_AT_FIRST);
    }
    return commands.filter((command) => words.every((word) => `${command.label} ${command.detail ?? ""} ${command.group}`.toLowerCase().includes(word)));
  }, [commands, query]);

  useLayoutEffect(() => {
    const row = list.current?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    if (!ground.current) return;
    ground.current.style.opacity = row ? "1" : "0";
    if (!row) return;
    ground.current.style.transform = `translateY(${row.offsetTop}px)`;
    ground.current.style.height = `${row.offsetHeight}px`;
  }, [active, matches]);
  useEffect(() => {
    list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const choose = (command: Command | undefined) => {
    if (!command) return;
    onClose();
    command.run();
  };
  return (
    <>
      <div className="palette-search">
        <Icon name="search" />
        <input
          data-autofocus
          role="combobox"
          aria-expanded
          aria-controls="palette-list"
          aria-activedescendant={matches[active] ? `palette-${active}` : undefined}
          value={query}
          placeholder="Do something, or find a session"
          aria-label="Find a command or a session"
          spellCheck={false}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") setActive((index) => (index + 1) % Math.max(1, matches.length));
            else if (event.key === "ArrowUp") setActive((index) => (index - 1 + matches.length) % Math.max(1, matches.length));
            else if (event.key === "Enter") choose(matches[active]);
            else return;
            event.preventDefault();
          }}
        />
      </div>
      {matches.length === 0 ? (
        <div className="empty">
          <Mitt mood="glance" scale={2} />
          <span>Nothing matches “{query}”.</span>
        </div>
      ) : null}
      <ul className="palette-list" id="palette-list" ref={list} role="listbox" aria-label="Commands and sessions">
        <span className="palette-ground" ref={ground} aria-hidden />
        {matches.map((command, index) => (
          <li key={command.id} role="presentation">
            {index === 0 || matches[index - 1]!.group !== command.group ? <div className="palette-group">{command.group}</div> : null}
            <div
              id={`palette-${index}`}
              role="option"
              aria-selected={index === active}
              data-index={index}
              className="palette-item"
              onMouseMove={() => index !== active && setActive(index)}
              onClick={() => choose(command)}
            >
              <span className="palette-mark">{command.mark}</span>
              <span className="palette-label">
                {command.label}
                {command.detail ? <span className="palette-detail">{command.detail}</span> : null}
              </span>
              {command.hint ? <kbd>{command.hint}</kbd> : null}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

/** Everything the page can do, and every session, a few letters away. */
export function Palette({ open, commands, onClose }: { open: boolean; commands: ReadonlyArray<Command>; onClose: () => void }) {
  const { ref, present, state } = usePresence<HTMLDivElement>(open);
  const box = useRef<HTMLDivElement>(null);
  const back = useRef<Element | null>(null);
  useDismiss(box, onClose, { enabled: open });
  useLayoutEffect(() => {
    if (!open) return;
    back.current = document.activeElement;
    box.current?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    return () => {
      if (!document.activeElement || document.activeElement === document.body || box.current?.contains(document.activeElement)) (back.current as HTMLElement | null)?.focus?.();
    };
  }, [open]);
  if (!present) return null;
  return createPortal(
    <div className="palette-layer" ref={ref} data-state={state} inert={!open}>
      <div className="palette" ref={box} role="dialog" aria-modal="true" aria-label="Commands">
        <Commands commands={commands} onClose={onClose} />
      </div>
    </div>,
    document.body,
  );
}
