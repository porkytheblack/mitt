"use client";

import { useState, type ReactNode } from "react";
import { api } from "@/lib/api";
import { whereFrom, type Changes, type Runs, type SourceView, type Updates } from "@/lib/additions";
import { plural } from "@/lib/describe";
import type { Placed, Setup } from "@/lib/setup";
import { Mitt } from "../mitt/Mitt";
import { Tray, useAsItOpens, type TrayState } from "../ui/Tray";
import { listed, Problem, useSaving } from "./parts";

// What adding a skill and adding a plugin have in common: where from, what
// would run, and what is newer.

/** Where something was brought from, as a link where its host has a page for it. */
export function From({ source }: { source: SourceView }) {
  const text = whereFrom(source);
  return source.page ? (
    <a className="link" href={source.page} target="_blank" rel="noreferrer">
      {text}
    </a>
  ) : (
    <>{text}</>
  );
}

/** The box for whatever says where something is, read as soon as it is pasted. */
export function WhereForm({
  examples,
  busy,
  problem,
  text,
  onText,
  onLook,
  children,
}: {
  examples: ReadonlyArray<readonly [what: string, example: string]>;
  busy: boolean;
  problem: string | undefined;
  text: string;
  onText: (text: string) => void;
  onLook: (text: string) => void;
  /** Beside the button that looks. */
  children?: ReactNode;
}) {
  return (
    <form
      className="tray-pad form"
      onSubmit={(event) => {
        event.preventDefault();
        if (text.trim() && !busy) onLook(text);
      }}
    >
      <label className="field">
        <span>Paste where it is</span>
        <textarea
          className="mono"
          rows={2}
          data-autofocus
          value={text}
          spellCheck={false}
          onChange={(event) => onText(event.target.value)}
          onPaste={(event) => {
            const pasted = event.clipboardData.getData("text");
            if (text || busy || !pasted.trim()) return;
            event.preventDefault();
            onText(pasted);
            onLook(pasted);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey) return;
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }}
        />
      </label>
      {busy ? (
        <div className="thing-wait">
          <Mitt mood="run" scale={2} />
          <span>Fetching it to see what is in there…</span>
        </div>
      ) : (
        <ul className="examples">
          {examples.map(([what, example]) => (
            <li key={what}>
              <span>{what}</span>
              <code>{example}</code>
            </li>
          ))}
        </ul>
      )}
      <Problem>{problem}</Problem>
      <div className="tray-actions">
        {children}
        <span className="spacer" />
        <button type="submit" className="button primary" disabled={busy || !text.trim()}>
          Look
        </button>
      </div>
    </form>
  );
}

/** When a hook runs, by the name its file gives the moment. */
const WHEN: Readonly<Record<string, string>> = {
  SessionStart: "As a session starts",
  UserPromptSubmit: "As you send a message",
  PreToolUse: "Before a step",
  PostToolUse: "After a step",
  Stop: "As the work ends",
};
export const whenOf = (event: string): string => WHEN[event] ?? event;

const SIGN_IN = { yes: "You sign in to it under MCP servers once it is here.", maybe: "It may want you to sign in, under MCP servers once it is here." } as const;

/** Every command that would run and every server that would be started or reached, whole. */
export function RunsList({ hooks, servers }: Runs) {
  return (
    <ul className="runs">
      {hooks.map((hook, index) => (
        <li key={`hook-${index}`}>
          <span>
            {whenOf(hook.event)}
            {hook.matcher ? <span className="set-hint">{hook.matcher.split("|").join(", ")}</span> : null}
          </span>
          <code>{hook.command}</code>
        </li>
      ))}
      {servers.map((server) => (
        <li key={`server-${server.name}`}>
          <span>
            {server.transport === "http" ? "Connects to" : "Starts"} {server.name}
          </span>
          {server.lacks ? <span className="set-note">Not set up: its definition leaves out {server.lacks}.</span> : <code>{server.runs}</code>}
          {server.signsIn ? <span className="set-note">{SIGN_IN[server.signsIn]}</span> : null}
        </li>
      ))}
    </ul>
  );
}

/** Files by name, the first few and how many more there are. */
export const someOf = (files: ReadonlyArray<string>, most = 4): string => (files.length > most ? `${files.slice(0, most).join(", ")} and ${files.length - most} more` : listed(files));

/** Looks for newer versions, and says what came of it. */
export function LookForUpdates({ updates: { states, looking, problem, look } }: { updates: Updates }) {
  const newer = states ? [...states.values()].filter(({ state }) => state === "newer").length : 0;
  return (
    <span className="updates">
      {problem ? <span className="set-hint">{problem}</span> : states && !looking ? <span className="set-hint">{newer ? `${plural(newer, "update")}` : "Nothing newer"}</span> : null}
      <button type="button" className="button small quiet" disabled={looking} onClick={look}>
        {looking ? "Looking…" : "Look for updates"}
      </button>
    </span>
  );
}

/** Beside something's name: that there is a newer one, or that it can't be found any more. */
export function UpdatePill({ item, updates, onOpen }: { item: Placed; updates: Updates; onOpen: (from: HTMLElement) => void }) {
  const found = updates.states?.get(item.id);
  if (found?.state === "newer") {
    return (
      <button type="button" className="button small" onClick={(event) => onOpen(event.currentTarget)}>
        Update
      </button>
    );
  }
  return found?.state === "gone" || found?.state === "unknown" ? (
    <span className="pill" data-tone="bad" title={found.problem}>
      {found.state === "gone" ? "No longer there" : "Couldn't look"}
    </span>
  ) : null;
}

/** What taking the newer version of something changes, and what would run then that doesn't now. */
export function UpdateTray({ tray, item, projectId, onTaken }: { tray: TrayState; item: Placed | undefined; projectId: string | null; onTaken: (setup: Setup, id: string) => void }) {
  const [changes, setChanges] = useState<Changes>();
  const { busy, problem, run } = useSaving();
  useAsItOpens(tray, () => {
    setChanges(undefined);
    if (item) void run(async () => setChanges(await api.openUpdate(projectId, item.id)));
  });
  if (!item) return null;
  const counts = changes ? ([[changes.added, "new"], [changes.changed, "changed"], [changes.removed, "removed"]] as const).filter(([files]) => files.length > 0) : [];
  const runs = changes && changes.runs.hooks.length + changes.runs.servers.length > 0;
  const take = async () => {
    if (!changes) return;
    if (await run(async () => onTaken((await api.takeUpdate(projectId, item.id, changes.at)).setup, item.id))) tray.close();
  };
  return (
    <Tray tray={tray} title={`Update ${item.name}`} width={520}>
      <div className="tray-pad form">
        {changes ? (
          <>
            <p className="form-note">
              <From source={changes.source} />
              {changes.version ? <>, version {changes.version}</> : null}. {counts.length ? listed(counts.map(([files, how]) => `${plural(files.length, "file")} ${how}`)) : "No file differs"}.
            </p>
            {runs ? (
              <div className="field">
                <span>It would run these, which it doesn&apos;t now</span>
                <RunsList {...changes.runs} />
              </div>
            ) : (
              <p className="form-note">It runs nothing by itself that it doesn&apos;t already.</p>
            )}
            {changes.scripts.length ? <p className="form-note">Scripts that are new or changed: {someOf(changes.scripts)}.</p> : null}
            {changes.editedHere ? <p className="form-note form-warning">It was changed here since you added it. Those changes aren&apos;t carried over; the old files are kept.</p> : null}
          </>
        ) : problem ? null : (
          <p className="form-note">Fetching the newer one…</p>
        )}
        <Problem>{problem}</Problem>
        {changes ? (
          <div className="tray-actions">
            <span className="spacer" />
            <button type="button" className="button primary" disabled={busy} onClick={() => void take()}>
              {busy ? "Updating…" : "Update it"}
            </button>
          </div>
        ) : null}
      </div>
    </Tray>
  );
}
