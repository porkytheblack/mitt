"use client";

import { useImperativeHandle, useRef, type KeyboardEvent, type Ref } from "react";
import type { Attachment } from "@/lib/attachments";
import type { Unsent } from "@/lib/conversation";
import { withBack } from "@/lib/drafts";
import { actionIn, type PageAction } from "@/lib/suggestions";
import { pastedFiles, useAttachments } from "@/lib/use-attachments";
import { spotOf, useWriting, type Spot } from "@/lib/writing";
import { AttachmentList } from "../dock/AttachmentList";
import { Icon } from "../ui/Icon";

export interface LetterBoxHandle {
  focus(): void;
  fill(text: string): void;
  attach(files: ReadonlyArray<File>): void;
  /** Puts a message back, ahead of whatever is being written. */
  restore(message: Unsent): void;
}

interface LetterBoxProps {
  readonly ref: Ref<LetterBoxHandle>;
  /** What was begun in this conversation is kept under its name. */
  readonly draft: string;
  readonly name: string;
  readonly busy: boolean;
  /** What a `/name` does here, instead of being sent. */
  readonly actions: ReadonlyArray<PageAction>;
  /** The daemon can take any file as it is. */
  readonly anyFile: boolean;
  readonly onSend: (text: string, attachments: ReadonlyArray<Attachment>) => void;
  /** Brings back the last message it hasn't read; false when there is none. */
  readonly onRecall: () => boolean;
  readonly onStop: () => void;
  /** Where the caret is while the person writes. */
  readonly onWriting: (spot: Spot | undefined) => void;
  /** Talks with it instead, where the daemon can hold a call. */
  readonly onCall: (() => void) | undefined;
}

/** Where the person writes to their own agent: words and files, and nothing to set. */
export function LetterBox({ ref, draft, name, busy, actions, anyFile, onSend, onRecall, onStop, onWriting, onCall }: LetterBoxProps) {
  const { area, text, now, typed, write } = useWriting(draft);
  const attachments = useAttachments(anyFile);
  const files = useRef<HTMLInputElement>(null);
  const written = text.trim() !== "" || attachments.list.length > 0;
  const ready = written && attachments.reading === 0;
  useImperativeHandle(ref, () => ({
    focus: () => area.current?.focus(),
    fill: (value) => {
      write(value);
      area.current?.focus();
    },
    attach: (list) => {
      attachments.attach(list);
      area.current?.focus();
    },
    restore: ({ text: back, files: list }) => {
      write(withBack(now(), back));
      attachments.putBack(list);
      area.current?.focus();
    },
  }));
  const send = () => {
    if (!ready) return;
    const action = actionIn(text, actions);
    write("");
    onWriting(undefined);
    if (action) return action.run();
    onSend(text, attachments.list);
    attachments.clear();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || event.shiftKey) return;
    if (event.key === "ArrowUp" && !text && onRecall()) event.preventDefault();
    if (event.key !== "Enter") return;
    event.preventDefault();
    send();
  };
  return (
    <form
      className="composer"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <AttachmentList attachments={attachments} />
      <div className="letter-line">
        <button type="button" className="round add" aria-label="Add files" title="Add files" onClick={() => files.current?.click()}>
          <Icon name="plus" />
        </button>
        <input
          ref={files}
          type="file"
          multiple
          hidden
          onChange={(event) => {
            attachments.attach([...(event.target.files ?? [])]);
            event.target.value = "";
          }}
        />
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
            onChange={({ target }) => {
              typed(target.value, target.selectionStart);
              onWriting(spotOf(target, target.value, target.selectionStart));
            }}
            onBlur={() => onWriting(undefined)}
            onKeyDown={onKeyDown}
            onPaste={(event) => {
              const pasted = pastedFiles(event.clipboardData);
              if (pasted.length === 0) return;
              event.preventDefault();
              attachments.attach(pasted);
            }}
          />
        </div>
        {onCall ? (
          <button type="button" className="round call-begin" aria-label={`Call ${name}`} title={`Talk with ${name} (⌘⇧K)`} onClick={onCall}>
            <Icon name="call" />
          </button>
        ) : null}
        {busy && !written ? (
          <button type="button" className="round stop" onClick={onStop} aria-label="Stop" title="Stop what it is doing">
            <span aria-hidden />
          </button>
        ) : (
          <button type="submit" className="round send" disabled={!ready} aria-label="Send" title="Send (⏎)">
            <Icon name="arrowUp" />
          </button>
        )}
      </div>
    </form>
  );
}
