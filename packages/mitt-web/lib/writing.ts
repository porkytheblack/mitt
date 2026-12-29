import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { draftOf, keepDraft } from "./drafts";

/** A place on the screen. */
export interface Spot {
  readonly x: number;
  readonly y: number;
}

/** The width of one letter, near enough to look at where someone is typing. */
const LETTER = 7.4;

/** About where the caret is on the screen. */
export function spotOf(area: HTMLTextAreaElement | null, text: string, caret: number): Spot | undefined {
  const box = area?.getBoundingClientRect();
  if (!box) return undefined;
  const line = caret - (text.lastIndexOf("\n", caret - 1) + 1);
  return { x: box.left + ((line * LETTER) % box.width), y: box.top + box.height / 2 };
}

export interface Writing {
  /** For the box it is written in. */
  readonly area: RefObject<HTMLTextAreaElement | null>;
  readonly text: string;
  readonly caret: number;
  readonly setCaret: (at: number) => void;
  /** What the box holds by now, for what comes in the same breath as a change. */
  readonly now: () => string;
  /** The person typed: the caret is there already. */
  readonly typed: (text: string, caret: number) => void;
  /** The page writes, and puts the caret where it belongs: at the end, unless told. */
  readonly write: (text: string, caret?: number) => void;
}

/** A text being written, kept as a draft under this name: what was begun under another comes back with it. */
export function useWriting(draft: string): Writing {
  const [text, setText] = useState("");
  const [caret, setCaret] = useState(0);
  const area = useRef<HTMLTextAreaElement>(null);
  const holds = useRef("");
  const caretNext = useRef<number>(undefined);

  const hold = (next: string, at: number) => {
    holds.current = next;
    setText(next);
    setCaret(at);
  };
  const typed = (next: string, at: number) => {
    hold(next, at);
    keepDraft(draft, next);
  };
  /** Puts the caret there once the text is on the page: at once, if it already is. */
  const place = (next: string, at: number) => {
    if (next === holds.current) area.current?.setSelectionRange(at, at);
    else caretNext.current = at;
  };
  useEffect(() => {
    const kept = draftOf(draft);
    place(kept, kept.length);
    hold(kept, kept.length);
  }, [draft]);
  useLayoutEffect(() => {
    if (caretNext.current === undefined) return;
    area.current?.setSelectionRange(caretNext.current, caretNext.current);
    caretNext.current = undefined;
  }, [text]);

  return {
    area,
    text,
    caret,
    setCaret,
    now: () => holds.current,
    typed,
    write: (next, at = next.length) => {
      place(next, at);
      typed(next, at);
    },
  };
}
