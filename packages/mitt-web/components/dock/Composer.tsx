"use client";

import { useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent, type Ref } from "react";
import type { Attachment } from "@/lib/attachments";
import type { Unsent } from "@/lib/conversation";
import { withBack } from "@/lib/drafts";
import { useKnownNames } from "@/lib/known";
import { useNarrow } from "@/lib/motion";
import type { AgentView } from "@/lib/setup";
import { useSuggestions, type PageAction, type Suggestion } from "@/lib/suggestions";
import { replaceTrigger, tokensOf, triggerAt, type Known } from "@/lib/triggers";
import { MODES, nextMode, type Mode, type SlashCommand } from "@/lib/types";
import { useAttachments } from "@/lib/use-attachments";
import { useWriting } from "@/lib/writing";
import { Segmented, Smooth, Unfold, type Segment } from "../motion";
import { Icon } from "../ui/Icon";
import { useTray } from "../ui/Tray";
import { AddTray } from "./AddTray";
import { AttachmentList } from "./AttachmentList";
import { suggestionId, Suggestions } from "./Suggestions";

export interface ComposerHandle {
  focus(): void;
  fill(text: string): void;
  /** Puts a message back, ahead of whatever is being written. */
  restore(message: Unsent): void;
  attach(files: ReadonlyArray<File>): void;
  /** Nothing is written or attached. */
  empty(): boolean;
  /** Where its text is on the screen: a sent message leaves from there. */
  place(): DOMRect | undefined;
}

export interface Spot {
  readonly x: number;
  readonly y: number;
}

const PLACEHOLDER: Record<Mode, string> = {
  build: "Ask Mitt to make or change something",
  plan: "Ask about the code. In plan mode nothing changes.",
  auto: "Ask Mitt for a change. A reviewer answers its approvals and brings you the rest.",
};

const RUNNING = "Add to what Mitt is doing. It reads this at its next step.";
/** What fits on one line of a narrow page. */
const firstSentence = (text: string): string => /^[^.]+/.exec(text)?.[0] ?? text;

const MODE_LABEL: Record<Mode, string> = { plan: "Plan", build: "Build", auto: "Auto" };
const MODE_TITLE: Record<Mode, string> = {
  plan: "Reads only: nothing that writes is offered",
  build: "Reads, edits and runs commands, asking you first where it can't check",
  auto: "Like build, but a reviewer answers approvals and brings you only what it should",
};
const MODE_SEGMENTS: ReadonlyArray<Segment<Mode>> = MODES.map((value) => ({ value, label: MODE_LABEL[value], title: MODE_TITLE[value] }));

/** The width of one letter, near enough to look at where someone is typing. */
const LETTER = 7.4;

/** The text as written, with the words that stand for something marked: it lies under the box's own, which is clear. */
function Ink({ tokens }: { tokens: ReturnType<typeof tokensOf> }) {
  return (
    <div className="writing-ink" aria-hidden>
      {tokens.map((token, index) =>
        token.kind ? (
          <span key={index} className="token" data-kind={token.kind}>
            {token.text}
          </span>
        ) : (
          token.text
        ),
      )}
      {/* A last empty line takes room only with something on it. */}
      {"\n"}
    </div>
  );
}

/** Keeps `--lift` on the dock at this box's height, so what opens in it doesn't move the composer below it. */
function useLift() {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = box.current;
    const dock = element?.closest<HTMLElement>(".dock");
    if (!element || !dock) return;
    const watcher = new ResizeObserver(() => dock.style.setProperty("--lift", `${element.offsetHeight}px`));
    watcher.observe(element);
    return () => watcher.disconnect();
  }, []);
  return box;
}

export function Composer({
  ref,
  draft,
  mode,
  onMode,
  running,
  lastSent,
  actions,
  commands,
  agents,
  root,
  anyFile,
  onSend,
  onStop,
  onWriting,
  onExpect,
}: {
  ref?: Ref<ComposerHandle>;
  /** Names what is being written here: what was begun under it comes back. */
  draft: string;
  mode: Mode;
  onMode: (mode: Mode) => void;
  running: boolean;
  /** What the person sent last, for ↑ in an empty box. */
  lastSent: string | undefined;
  /** What `/` does on this page, runs, and what `@` names. */
  actions: ReadonlyArray<PageAction>;
  commands: ReadonlyArray<SlashCommand>;
  agents: ReadonlyArray<AgentView>;
  /** The folder `@` searches. */
  root: string | undefined;
  /** The daemon can take files the model doesn't read by itself. */
  anyFile: boolean;
  /** `after`: wait for the current work to finish instead of joining it. */
  onSend: (text: string, after: boolean, attachments: ReadonlyArray<Attachment>) => void;
  onStop: () => void;
  /** Where on the screen something is being written; undefined once the box is left. */
  onWriting: (spot: Spot | undefined) => void;
  /** Says what should be handed back, where the daemon keeps that. */
  onExpect: (() => void) | undefined;
}) {
  const { area, text, caret, setCaret, now, typed, write } = useWriting(draft);
  const [picked, setPicked] = useState(0);
  // Where the menu was closed with Escape: it stays closed for that word.
  const [dismissed, setDismissed] = useState<number>();
  const [mentioned, setMentioned] = useState<ReadonlySet<string>>(new Set());
  const attachments = useAttachments(anyFile);
  const add = useTray("add");
  const files = useRef<HTMLInputElement>(null);

  useImperativeHandle(ref, () => ({
    focus: () => area.current?.focus(),
    fill: (value) => {
      write(value);
      area.current?.focus();
    },
    restore: ({ text: back, files: list }) => {
      if (back) write(withBack(now(), back));
      attachments.putBack(list);
      area.current?.focus();
    },
    attach: (list) => {
      attachments.attach(list);
      area.current?.focus();
    },
    empty: () => !now().trim() && attachments.list.length === 0,
    place: () => area.current?.getBoundingClientRect(),
  }));

  // ── The menu ───────────────────────────────────────────────────────────
  const names = useKnownNames();
  const known = useMemo<Known>(() => ({ ...names, commands: new Set([...names.commands, ...actions.map((action) => action.name)]), files: mentioned }), [names, actions, mentioned]);
  const narrow = useNarrow();
  const says = running ? RUNNING : PLACEHOLDER[mode];
  const tokens = useMemo(() => tokensOf(text, known), [text, known]);
  // File names aren't misspelt words.
  const marked = tokens.some((token) => token.kind);
  const asked = useMemo(() => triggerAt(text, caret), [text, caret]);
  const trigger = asked && dismissed !== asked.from ? asked : undefined;
  if (!asked && dismissed !== undefined) setDismissed(undefined);
  const { list } = useSuggestions(trigger, { actions, commands, agents, root });
  const at = Math.min(picked, list.length - 1);
  const choice = list[at];
  const word = trigger ? `${trigger.kind}:${trigger.query}` : "";
  const [pickedFor, setPickedFor] = useState(word);
  if (pickedFor !== word) {
    setPickedFor(word);
    setPicked(0);
  }

  const send = (value: string, after: boolean) => {
    if (attachments.reading > 0 || (!value.trim() && attachments.list.length === 0)) return;
    // Something the page does, written out in full.
    const name = /^\/([\w:-]+)$/.exec(value.trim())?.[1];
    const action = name && !names.commands.has(name) ? actions.find((item) => item.name === name) : undefined;
    write("");
    if (action) return action.run();
    onSend(value, after, attachments.list);
    attachments.clear();
  };

  /** Enter runs a command that needs nothing more; Tab and a click fill it in. A folder is walked into with Tab. */
  const choose = (suggestion: Suggestion, how: "enter" | "tab" | "click") => {
    if (!trigger) return;
    if (suggestion.run) {
      const { text: rest, caret: next } = replaceTrigger(text, trigger, "");
      write(rest, next);
      suggestion.run();
      return;
    }
    const alone = text.trim() === text.slice(trigger.from, trigger.to);
    if (how === "enter" && trigger.kind === "command" && alone && !suggestion.hint) return send(suggestion.insert!, false);
    const into = how === "tab" ? suggestion.into : undefined;
    const by = into ?? suggestion.insert!;
    if (trigger.kind === "mention" && !into) setMentioned((current) => new Set(current).add(by.slice(1).replace(/^"|"$/g, "")));
    const { text: next, caret: nextCaret } = replaceTrigger(text, trigger, by);
    write(next, nextCaret);
    area.current?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    const plain = !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey;
    if (choice) {
      if (plain && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
        event.preventDefault();
        setPicked((at + (event.key === "ArrowDown" ? 1 : -1) + list.length) % list.length);
        return;
      }
      if (plain && (event.key === "Tab" || event.key === "Enter")) {
        event.preventDefault();
        choose(choice, event.key === "Tab" ? "tab" : "enter");
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setDismissed(trigger?.from);
        return;
      }
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      send(text, running && event.altKey);
    } else if (event.key === "Tab" && event.shiftKey) {
      event.preventDefault();
      onMode(nextMode(mode));
    } else if (event.key === "ArrowUp" && !text && lastSent) {
      event.preventDefault();
      write(lastSent);
    }
  };

  // A screenshot or copied image pastes as a file; copied text stays text.
  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = [...event.clipboardData.files];
    if (pasted.length === 0 || event.clipboardData.types.includes("text/plain")) return;
    event.preventDefault();
    attachments.attach(pasted);
  };

  const onChange = (value: string, position: number) => {
    typed(value, position);
    const box = area.current?.getBoundingClientRect();
    if (!box) return;
    const line = position - (value.lastIndexOf("\n", position - 1) + 1);
    onWriting({ x: box.left + ((line * LETTER) % box.width), y: box.top + box.height / 2 });
  };

  /** Starts a mention or a command where the caret is. */
  const type = (character: "@" | "/") => {
    const before = text.slice(0, caret);
    const gap = before && !/\s$/.test(before) ? " " : "";
    write(`${before}${gap}${character}${text.slice(caret)}`, caret + gap.length + 1);
    area.current?.focus();
  };

  const written = text.trim().length > 0 || attachments.list.length > 0;
  const lifted = useLift();
  // The menu keeps what it showed while it folds away.
  const menu = choice && trigger ? { list, picked: at, trigger } : undefined;
  const [lastMenu, setLastMenu] = useState(menu);
  if (menu && (menu.list !== lastMenu?.list || menu.picked !== lastMenu.picked || menu.trigger !== lastMenu.trigger)) setLastMenu(menu);
  const shown = menu ?? lastMenu;
  return (
    <div className="composer-wrap">
      <div className="suggest-room" ref={lifted}>
        <Unfold open={menu !== undefined} className="suggest-unfold">
          {shown ? (
            <Smooth>
              <Suggestions
                list={shown.list}
                picked={shown.picked}
                query={shown.trigger.query}
                trigger={shown.trigger.kind}
                onPick={setPicked}
                onChoose={(suggestion) => choose(suggestion, "click")}
              />
            </Smooth>
          ) : null}
        </Unfold>
      </div>
      <form
        className="composer"
        data-mode={mode}
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          send(text, false);
        }}
      >
        <AttachmentList attachments={attachments} />
        <div className="writing" onClick={() => area.current?.focus()}>
          <Ink tokens={tokens} />
          <textarea
            ref={area}
            rows={1}
            value={text}
            role="combobox"
            aria-expanded={Boolean(choice)}
            aria-autocomplete="list"
            aria-controls="suggestions"
            aria-activedescendant={choice ? suggestionId(choice) : undefined}
            placeholder={narrow ? firstSentence(says) : says}
            aria-label="Message to Mitt"
            spellCheck={!marked}
            onChange={(event) => onChange(event.target.value, event.target.selectionStart)}
            onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            onBlur={() => onWriting(undefined)}
          />
        </div>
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
        <div className="composer-bar">
          <button type="button" className="round add" aria-label="Add files, mentions and commands" aria-expanded={add.open} title="Add files, mentions and commands" onClick={(event) => (add.open ? add.close() : add.show(event.currentTarget))}>
            <Icon name="plus" />
          </button>
          <Segmented segments={MODE_SEGMENTS} value={mode} onChange={onMode} label="Mode" className="modes" />
          <span className="composer-hint" key={running ? "running" : "idle"}>
            {running ? (
              <>
                <kbd>⌥⏎</kbd> send after this work
              </>
            ) : (
              <>
                <kbd>⇧⇥</kbd> mode
              </>
            )}
          </span>
          <span className="spacer" />
          {running ? (
            <button type="button" className="round stop" onClick={onStop} aria-label="Stop" title="Stop (esc)">
              <span aria-hidden />
            </button>
          ) : null}
          {!running || written ? (
            <button type="submit" className="round send" disabled={!written || attachments.reading > 0} aria-label="Send" title={running ? "Send: Mitt reads it at its next step (⏎)" : "Send (⏎)"}>
              <Icon name="arrowUp" />
            </button>
          ) : null}
        </div>
      </form>
      <AddTray tray={add} anyFile={anyFile} onFiles={() => files.current?.click()} onType={type} onExpect={onExpect} />
    </div>
  );
}
