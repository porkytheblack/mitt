"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { approvalVerb, shownPattern } from "@/lib/describe";
import { anythingOpen, reducedMotion } from "@/lib/motion";
import type { ToolItem } from "@/lib/timeline";
import { Smooth, Unfold } from "../motion";
import { AskCard, type Decision } from "./AskCard";

export type Decide = (tool: ToolItem, decision: Decision, always?: boolean) => void;

/** A key pressed as the question arrives was meant for something else. */
const SETTLE_MS = 450;
const LEAVE_MS = 260;

/** Whether the person is in the middle of writing: the question then waits beside them. */
const writing = (): boolean => {
  const at = document.activeElement;
  return (at instanceof HTMLTextAreaElement || at instanceof HTMLInputElement) && at.value.trim().length > 0;
};

function Always({ tool, words }: { tool: ToolItem; words: string | undefined }) {
  const patterns = tool.allow?.filter((pattern) => !pattern.startsWith("mcp__")) ?? [];
  if (patterns.length === 0) return <>{words}</>;
  return (
    <>
      Always allow{" "}
      {patterns.map((pattern, index) => (
        <span key={pattern}>
          {index > 0 ? (index === patterns.length - 1 ? " and " : ", ") : null}
          <code>{shownPattern(pattern)}</code>
        </span>
      ))}{" "}
      here
    </>
  );
}

function Question({ tool, elsewhere = false, ready = true, leaving, onDecide }: { tool: ToolItem; elsewhere?: boolean; ready?: boolean; leaving?: Decision; onDecide: (decision: Decision, always?: boolean) => void }) {
  const allow = useRef<HTMLButtonElement>(null);
  const words = approvalVerb(tool);
  const always = !elsewhere && (words.always !== undefined || Boolean(tool.allow?.length));
  useEffect(() => {
    if (ready && !leaving && !writing() && !anythingOpen()) allow.current?.focus({ preventScroll: true });
  }, [ready, leaving]);
  const why =
    tool.review?.verdict === "escalate" ? (
      <>
        <span className="pill" data-tone="blue">
          Auto
        </span>
        brought this to you: {tool.review.reason}
      </>
    ) : undefined;
  return (
    <AskCard tool={tool} why={why} {...(leaving ? { leaving } : {})}>
      <button ref={allow} type="button" className="button sun" onClick={() => onDecide("approve")}>
        {words.allow} <kbd>Y</kbd>
      </button>
      <button type="button" className="button" onClick={() => onDecide("deny")}>
        Deny <kbd>N</kbd>
      </button>
      {always ? (
        <button
          type="button"
          className="button quiet"
          onClick={() => onDecide("approve", true)}
          title={tool.allow?.length ? "Mitt runs these without asking in this project from now on, in every session. Credentials still ask." : undefined}
        >
          <span className="ask-always">
            <Always tool={tool} words={words.always} />
          </span>{" "}
          <kbd>A</kbd>
        </button>
      ) : null}
    </AskCard>
  );
}

/** How many questions there were since the tray opened, answered ones too: the second of three reads "2 of 3". */
function useCounted(asks: ReadonlyArray<ToolItem>): number {
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set());
  if (asks.length === 0 && seen.size > 0) setSeen(new Set());
  else if (asks.some((tool) => !seen.has(tool.key))) setSeen(new Set([...seen, ...asks.map((tool) => tool.key)]));
  return Math.max(seen.size, asks.length);
}

/**
 * What waits for the person, in one place over the composer: one question at
 * a time, the next behind it. Y allows, N or Escape denies, A allows it from
 * now on, from anywhere on the page but a box being written in.
 */
export function Approvals({
  asks,
  onDecide,
  from,
  ready = true,
}: {
  asks: ReadonlyArray<ToolItem>;
  onDecide: Decide;
  /** Whose question it is, when it isn't the session's on screen. That one is answered for now only. */
  from?: (tool: ToolItem) => string | undefined;
  /** Whether Enter allows it at once. Not where somebody may press any key to wake the screen. */
  ready?: boolean;
}) {
  const current = asks[0];
  const [leaving, setLeaving] = useState<{ readonly tool: ToolItem; readonly decision: Decision }>();
  // Kept while the tray folds up after the last one.
  const [last, setLast] = useState<ToolItem>();
  if (current && current !== last) setLast(current);
  const since = useRef(0);
  const total = useCounted(asks);
  const elsewhere = current !== undefined && from?.(current) !== undefined;
  useEffect(() => {
    since.current = performance.now();
  }, [current?.key]);

  const decide = useCallback(
    (decision: Decision, always = false) => {
      if (!current || performance.now() - since.current < SETTLE_MS) return;
      if (always && elsewhere) return;
      if (always && approvalVerb(current).always === undefined && !current.allow?.length) return;
      if (!reducedMotion()) {
        setLeaving({ tool: current, decision });
        setTimeout(() => setLeaving(undefined), LEAVE_MS);
      }
      onDecide(current, decision, always);
    },
    [current, elsewhere, onDecide],
  );
  const answer = useCallback(
    (event: Pick<globalThis.KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "preventDefault" | "stopPropagation">, escape: boolean) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === "y") decide("approve");
      else if (key === "a") decide("approve", true);
      else if (key === "n" || (escape && key === "escape")) decide("deny");
      else return;
      event.preventDefault();
      event.stopPropagation();
    },
    [decide],
  );
  useEffect(() => {
    if (!current) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      const at = event.target;
      if (event.defaultPrevented || anythingOpen() || at instanceof HTMLInputElement || at instanceof HTMLTextAreaElement) return;
      answer(event, false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [current, answer]);

  const shown = current ?? last;
  const whose = shown && from?.(shown);
  return (
    <Unfold open={current !== undefined} className="ask-unfold">
      {shown ? (
        <section
          className="ask"
          aria-label="Waiting for you"
          data-more={Math.min(2, Math.max(0, asks.length - 1)) || undefined}
          onKeyDown={(event: KeyboardEvent) => answer(event.nativeEvent, true)}
        >
          <div className="ask-count" role="status">
            <span className="dot" data-tone="sun" aria-hidden />
            Waiting for you
            {total > 1 && current ? (
              <span className="ask-of">
                {total - asks.length + 1} of {total}
              </span>
            ) : null}
            {whose ? <span className="ask-of">{whose}</span> : null}
          </div>
          <div className="ask-deck">
            <Smooth>
              <Question key={shown.key} tool={shown} elsewhere={whose !== undefined} ready={ready} onDecide={decide} />
            </Smooth>
            {leaving && leaving.tool.key !== shown.key ? <Question key={`left-${leaving.tool.key}`} tool={leaving.tool} leaving={leaving.decision} onDecide={() => undefined} /> : null}
          </div>
        </section>
      ) : null}
    </Unfold>
  );
}
