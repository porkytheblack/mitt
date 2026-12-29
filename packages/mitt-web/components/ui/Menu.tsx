"use client";

import { useRef, useState, type ReactNode } from "react";
import { Floating } from "./Floating";
import { Icon, type IconName } from "./Icon";

export interface MenuItem {
  readonly label: string;
  /** Tells it from others, where labels can be the same. */
  readonly key?: string;
  readonly icon?: IconName;
  readonly hint?: string;
  /** What stands at its end. */
  readonly end?: ReactNode;
  readonly danger?: boolean;
  /** In a list of places: the one the person is at. */
  readonly current?: boolean;
  readonly run: () => void;
}

/** A button that opens a short list of actions. */
export function Menu({
  label,
  items,
  className,
  icon = "more",
  button = "icon-button",
  face,
  width = 210,
}: {
  label: string;
  items: ReadonlyArray<MenuItem>;
  className?: string;
  icon?: IconName;
  /** The button's own class. */
  button?: string;
  /** What the button shows in place of an icon. */
  face?: ReactNode;
  width?: number;
}) {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState<HTMLButtonElement | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const step = (by: number) => {
    const entries = [...(list.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
    const at = entries.indexOf(document.activeElement as HTMLElement);
    entries[(at + by + entries.length) % entries.length]?.focus();
  };
  return (
    <span className={`menu ${className ?? ""}`} data-open={open ? "" : undefined}>
      <button
        ref={setFrom}
        type="button"
        className={button}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(event) => {
          // The menu sits on links (a session row): opening it isn't following them.
          event.preventDefault();
          event.stopPropagation();
          setOpen(!open);
        }}
      >
        {face ?? <Icon name={icon} />}
      </button>
      <Floating
        open={open}
        from={from}
        onClose={() => setOpen(false)}
        width={width}
        className="menu-list"
        role="menu"
        aria-label={label}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          step(event.key === "ArrowDown" ? 1 : -1);
        }}
      >
        <div ref={list}>
          {items.map((item, index) => (
            <button
              key={item.key ?? item.label}
              type="button"
              role="menuitem"
              className="menu-item"
              data-danger={item.danger ? "" : undefined}
              aria-current={item.current ? "true" : undefined}
              data-autofocus={index === 0 ? "" : undefined}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                setOpen(false);
                item.run();
              }}
            >
              {item.icon ? <Icon name={item.icon} /> : null}
              <span>{item.label}</span>
              {item.hint ? <kbd>{item.hint}</kbd> : null}
              {item.end}
            </button>
          ))}
        </div>
      </Floating>
    </span>
  );
}
