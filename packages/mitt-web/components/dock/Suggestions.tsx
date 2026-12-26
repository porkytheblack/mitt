"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import type { Suggestion } from "@/lib/suggestions";
import { Icon, Tile } from "../ui/Icon";

/** The part of a name that was typed, marked. */
function Matched({ text, query }: { text: string; query: string }) {
  const at = query ? text.toLowerCase().indexOf(query.toLowerCase()) : -1;
  if (at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <mark>{text.slice(at, at + query.length)}</mark>
      {text.slice(at + query.length)}
    </>
  );
}

export const suggestionId = (suggestion: Suggestion): string => `suggest-${suggestion.id.replace(/[^\w-]/g, "_")}`;

/** The menu over the composer: what the word being typed can become. */
export function Suggestions({
  list,
  picked,
  query,
  trigger,
  onPick,
  onChoose,
}: {
  list: ReadonlyArray<Suggestion>;
  picked: number;
  query: string;
  trigger: "command" | "mention";
  onPick: (index: number) => void;
  onChoose: (suggestion: Suggestion) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const ground = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const row = box.current?.querySelector<HTMLElement>(`[data-index="${picked}"]`);
    if (!row || !ground.current) return;
    ground.current.style.transform = `translateY(${row.offsetTop}px)`;
    ground.current.style.height = `${row.offsetHeight}px`;
  }, [picked, list]);
  useEffect(() => {
    box.current?.querySelector(`[data-index="${picked}"]`)?.scrollIntoView({ block: "nearest" });
  }, [picked]);

  const file = query.slice(query.lastIndexOf("/") + 1);
  return (
    <div className="suggest" ref={box}>
      <ul className="suggest-list" id="suggestions" role="listbox" aria-label={trigger === "command" ? "Commands" : "Files and agents"}>
        <span className="suggest-ground" ref={ground} aria-hidden />
        {list.map((suggestion, index) => (
          <li key={suggestion.id} role="presentation">
            {index === 0 || list[index - 1]!.group !== suggestion.group ? <div className="suggest-group">{suggestion.group}</div> : null}
            <div
              id={suggestionId(suggestion)}
              role="option"
              aria-selected={index === picked}
              data-index={index}
              className="suggest-row"
              onMouseMove={() => index !== picked && onPick(index)}
              onMouseDown={(event) => {
                // The composer keeps the focus.
                event.preventDefault();
                onChoose(suggestion);
              }}
            >
              <Tile kind={suggestion.tile} icon={suggestion.icon} />
              <span className="suggest-name">
                {trigger === "command" ? "/" : null}
                <Matched text={suggestion.name} query={trigger === "command" ? query : file} />
              </span>
              {suggestion.within ? <span className="suggest-within">{suggestion.within}</span> : null}
              {suggestion.about ? <span className="suggest-about">{suggestion.about}</span> : null}
              {suggestion.hint ? <span className="suggest-hint">{suggestion.hint}</span> : null}
              {suggestion.into && index === picked ? (
                <span className="suggest-hint">
                  <kbd>⇥</kbd> open
                </span>
              ) : null}
              {index === picked ? <Icon name="forward" /> : null}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
