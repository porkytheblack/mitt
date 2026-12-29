"use client";

import { useState } from "react";
import type { TrustState } from "@/lib/types";
import { Icon, Tile, type IconName, type TileKind } from "../ui/Icon";
import { Tray, type TrayState } from "../ui/Tray";
import { Strip } from "./Strip";

// A project's own MCP servers, hooks and language servers start programs on
// this computer, and its mitt.json can widen what runs without asking.
// None of it applies until the person allows it, here or in the terminal.

interface Kind {
  readonly name: string;
  /** What it wants, after "wants to". */
  readonly wants: (count: number) => string;
  readonly tile: TileKind;
  readonly icon: IconName;
}

const run = (one: string, many: string) => (count: number) => `run ${count === 1 ? one : `${count} ${many}`}`;
const KINDS: Readonly<Record<TrustState["kind"], Kind>> = {
  mcp: { name: "MCP server", wants: run("an MCP server", "MCP servers"), tile: "plug", icon: "plug" },
  hooks: { name: "hooks", wants: () => "run hooks", tile: "edit", icon: "hook" },
  settings: { name: "permissions", wants: () => "do more without asking", tile: "check", icon: "shield" },
  lsp: { name: "language server", wants: run("a language server", "language servers"), tile: "search", icon: "slash" },
};
/** Plugins may bring kinds of their own; those show as they come. */
const kindOf = (kind: string): Kind => (KINDS as Readonly<Record<string, Kind>>)[kind] ?? { name: kind, wants: () => `use ${kind}`, tile: "quiet", icon: "puzzle" };

/** "run an MCP server, run hooks and do more without asking" */
export function wantsOf(items: ReadonlyArray<TrustState>): string {
  const kinds = [...new Set(items.map((item) => item.kind))];
  const parts = kinds.map((kind) => kindOf(kind).wants(items.filter((item) => item.kind === kind).length));
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0] ?? "";
}

/** One thing it brings; `state` says whether it was allowed. */
export function TrustItem({ item, state = false }: { item: TrustState; state?: boolean }) {
  const kind = kindOf(item.kind);
  return (
    <li className="trust-item">
      <Tile kind={kind.tile} icon={kind.icon} />
      <div className="trust-text">
        <span className="trust-title">
          {item.title}
          <span className="trust-kind">{kind.name}</span>
        </span>
        <pre className="trust-detail">{item.detail}</pre>
        <span className="trust-source">{item.source.startsWith("installed") ? item.source : `from ${item.source}`}</span>
      </div>
      {state ? (
        <span className="pill" data-tone={item.allowed ? "ok" : "sun"}>
          {item.allowed ? "Allowed" : "Waiting"}
        </span>
      ) : null}
    </li>
  );
}

/** Allows the things with these keys. */
type Allow = (keys: ReadonlyArray<string>) => Promise<void>;

/** Allows what is shown, keeping what went wrong to show. */
function useAllowing(allow: Allow, shown: ReadonlyArray<TrustState>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const run = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await allow(shown.map(({ key }) => key));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

/** Each thing that waits, and the buttons to allow them all or leave them. */
export function TrustQuestion({ items, onAllow, onDismiss }: { items: ReadonlyArray<TrustState>; onAllow: Allow; onDismiss: () => void }) {
  const { busy, error, run } = useAllowing(onAllow, items);
  return (
    <>
      <ul className="trust-list">
        {items.map((item) => (
          <TrustItem key={item.key} item={item} />
        ))}
      </ul>
      {error ? (
        <p className="problem" role="alert">
          Couldn&apos;t allow {items.length === 1 ? "it" : "them"}: {error}
        </p>
      ) : null}
      <div className="strip-actions">
        <p className="strip-note">None of this runs until you allow it, and it asks again if it changes.</p>
        <button type="button" className="button small quiet" disabled={busy} onClick={onDismiss}>
          Not now
        </button>
        <button type="button" className="button small primary" disabled={busy} onClick={() => void run()}>
          {busy ? "Allowing…" : "Allow in this project"}
        </button>
      </div>
    </>
  );
}

/** What waits to be allowed, where the person starts work: one line, open to all of it. */
export function TrustStrip({ waiting, project, onAllow, onDismiss }: { waiting: ReadonlyArray<TrustState>; project: string; onAllow: Allow; onDismiss: () => void }) {
  // Kept while the strip folds away.
  const [shown, setShown] = useState(waiting);
  if (waiting.length && waiting !== shown) setShown(waiting);
  return (
    <Strip
      shown={waiting.length > 0}
      about="Waiting for you to allow"
      className="trust"
      line={(isOpen) => (
        <>
          <Icon name="shield" />
          <span className="strip-label">
            <strong>{project}</strong> wants to {wantsOf(shown)}
          </span>
          <span className="strip-more">{isOpen ? "Hide" : "Review"}</span>
        </>
      )}
    >
      <TrustQuestion items={shown} onAllow={onAllow} onDismiss={onDismiss} />
    </Strip>
  );
}

/** Everything in the project that runs programs or widens permissions, allowed or not. */
export function TrustTray({ tray, items, onAllow }: { tray: TrayState; items: ReadonlyArray<TrustState>; onAllow: Allow }) {
  const waiting = items.filter((item) => !item.allowed);
  const { busy, error, run } = useAllowing(onAllow, waiting);
  return (
    <Tray tray={tray} title="What this project may run" width={480}>
      {items.length === 0 ? (
        <p className="tray-text">Nothing in this project runs programs or widens permissions.</p>
      ) : (
        <ul className="trust-list">
          {[...waiting, ...items.filter((item) => item.allowed)].map((item) => (
            <TrustItem key={item.key} item={item} state />
          ))}
        </ul>
      )}
      {error ? (
        <p className="problem" role="alert">
          Couldn&apos;t allow them: {error}
        </p>
      ) : null}
      {waiting.length ? (
        <div className="tray-actions">
          <button type="button" className="button primary" disabled={busy} onClick={() => void run()}>
            {busy ? "Allowing…" : waiting.length === 1 ? "Allow the waiting one" : `Allow the ${waiting.length} waiting`}
          </button>
        </div>
      ) : null}
    </Tray>
  );
}
