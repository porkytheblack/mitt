"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { elapsed, type BackgroundTask } from "@/lib/activity";
import { api } from "@/lib/api";
import { addressesOf, endOf, isFailed, nameOf, shortAddress, useCommandOutput, type SessionCommand, type Stopping } from "@/lib/commands";
import { useComputer } from "@/lib/computer";
import { ago, useNow } from "@/lib/time";
import { Terminal } from "../chat/Call";
import { Unfold } from "../motion";
import { Icon } from "../ui/Icon";

// What a session has going on, each with the way to stop it: the commands and
// subagents of the turn, and the commands it left running beside it.

function StopButton({ what, isStopping, onStop }: { what: string; isStopping: boolean; onStop: () => void }) {
  return (
    <button type="button" className="icon-button going-stop" aria-label={isStopping ? `Stopping ${what}` : `Stop ${what}`} title={isStopping ? "Stopping…" : "Stop"} disabled={isStopping} onClick={onStop}>
      <Icon name="stop" />
    </button>
  );
}

function Elapsed({ since }: { since: string }) {
  return <span className="going-time">{elapsed(since, useNow(1000))}</span>;
}

/** One call of the turn under way. The turn goes on without it. */
export function TaskRow({ sessionId, task: { key, kind, label, command, startedAt, callUid }, stopping }: { sessionId: string; task: BackgroundTask; stopping: Stopping }) {
  return (
    <li className="going-row">
      <Icon name={kind === "subagent" ? "subagent" : "terminal"} />
      <span className="going-what" title={command ?? label}>
        {label}
      </span>
      {startedAt ? <Elapsed since={startedAt} /> : null}
      {callUid ? <StopButton what={label} isStopping={stopping.has(key)} onStop={() => stopping.stop(key, () => api.stopCall(sessionId, callUid))} /> : null}
    </li>
  );
}

/** The end of what it printed, at its last line. */
function Output({ command }: { command: SessionCommand }) {
  const output = useCommandOutput(command);
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const text = box.current?.querySelector("pre");
    if (text) text.scrollTop = text.scrollHeight;
  }, [output]);
  return (
    <div className="going-output" ref={box}>
      <Terminal command={command.command} output={output === "" ? "It has printed nothing yet." : output?.trimEnd() ?? "Reading it…"} />
    </div>
  );
}

/** One command it left running, or that has ended since. `opens` to what it printed. */
export function CommandRow({ command, stopping, opens = false }: { command: SessionCommand; stopping: Stopping; opens?: boolean }) {
  const [isOpen, setOpen] = useState(false);
  const { threadId, id, ended, startedAt } = command;
  const key = `${threadId}/${id}`;
  const name = nameOf(command);
  const addresses = addressesOf(command, useComputer());
  const what = <span className="going-what">{name}</span>;
  return (
    <li className="going-item" data-ended={ended ? (isFailed(ended) ? "failed" : "") : undefined}>
      <div className="going-row" title={command.command}>
        <Icon name="terminal" />
        {opens ? (
          <button type="button" className="going-open" aria-expanded={isOpen} onClick={() => setOpen(!isOpen)}>
            {what}
            <span className="chevron" aria-hidden />
          </button>
        ) : (
          what
        )}
        {addresses.map((address) => (
          <a key={address} className="going-address" href={address} target="_blank" rel="noreferrer">
            {shortAddress(address)}
          </a>
        ))}
        {ended ? <EndedWhen command={command} /> : <Elapsed since={startedAt} />}
        {ended ? null : <StopButton what={name} isStopping={stopping.has(key)} onStop={() => stopping.stop(key, () => api.stopCommand(threadId, id))} />}
      </div>
      {opens ? <Unfold open={isOpen}>{isOpen ? <Output command={command} /> : null}</Unfold> : null}
    </li>
  );
}

function EndedWhen({ command: { ended } }: { command: SessionCommand }) {
  const now = useNow(60_000);
  return ended ? <span className="going-time">{`${endOf(ended)}, ${ago(ended.at, now)}`}</span> : null;
}
