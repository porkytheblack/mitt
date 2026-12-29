"use client";

import { useImperativeHandle, type KeyboardEvent, type Ref } from "react";
import { withBack } from "@/lib/drafts";
import { useWriting } from "@/lib/writing";
import { Icon } from "../ui/Icon";

export interface LetterBoxHandle {
  focus(): void;
  fill(text: string): void;
  /** Puts a message back, ahead of whatever is being written. */
  restore(text: string): void;
}

/** Where the person writes to their own agent: words, and nothing to set. */
export function LetterBox({ ref, name, busy, onSend, onStop }: { ref: Ref<LetterBoxHandle>; name: string; busy: boolean; onSend: (text: string) => void; onStop: () => void }) {
  const { area, text, now, typed, write } = useWriting("partner");
  const written = text.trim() !== "";
  useImperativeHandle(ref, () => ({
    focus: () => area.current?.focus(),
    fill: (value) => {
      write(value);
      area.current?.focus();
    },
    restore: (back) => write(withBack(now(), back)),
  }));
  const send = () => {
    if (!written) return;
    onSend(text);
    write("");
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    send();
  };
  return (
    <form
      className="composer letter-box"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <div className="writing" onClick={() => area.current?.focus()}>
        <div className="writing-ink" aria-hidden>
          {text}
          {"\n"}
        </div>
        <textarea
          ref={area}
          rows={1}
          value={text}
          placeholder={`Write to ${name}`}
          aria-label={`Message to ${name}`}
          onChange={(event) => typed(event.target.value, event.target.selectionStart)}
          onKeyDown={onKeyDown}
        />
      </div>
      {busy && !written ? (
        <button type="button" className="round stop" onClick={onStop} aria-label="Stop" title="Stop what it is doing">
          <span aria-hidden />
        </button>
      ) : (
        <button type="submit" className="round send" disabled={!written} aria-label="Send" title="Send (⏎)">
          <Icon name="arrowUp" />
        </button>
      )}
    </form>
  );
}
