"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api } from "@/lib/api";
import { useKits } from "@/lib/kits";
import type { Decision, PermissionsView, SetupState } from "@/lib/setup";
import type { Project, TrustState } from "@/lib/types";
import { TrustItem } from "../dock/Trust";
import { Segmented } from "../motion";
import { Icon } from "../ui/Icon";
import { DECISION_TEXT, DecisionChoice, Group, Line, messageOf, Problem, useSaving } from "./parts";

const TONE: Readonly<Record<Decision, string | undefined>> = { allow: "ok", ask: "sun", deny: "bad" };
const WORD: Readonly<Record<Decision, string>> = { allow: "Allow", ask: "Ask", deny: "Never" };
const NEW: ReadonlyArray<{ readonly value: Decision; readonly label: string }> = [
  { value: "allow", label: "Allow" },
  { value: "ask", label: "Ask" },
  { value: "deny", label: "Never" },
];

type Rule = PermissionsView["commands"][number];

/** Where a rule was written, for someone who wants to change it. */
function fromText({ from }: Rule, kit: string): string | undefined {
  switch (from) {
    case "mitt.json":
      return "from mitt.json";
    case "here":
      return "allowed in this project";
    case "kit":
      return `from the ${kit} kit`;
    default:
      return undefined;
  }
}

function Commands({ view, project, kit, onChange }: { view: PermissionsView; project: string | undefined; /** The one in use, by name. */ kit: string; onChange: (command: { pattern: string; decision: Decision | null }) => Promise<boolean> }) {
  const [pattern, setPattern] = useState("");
  const [decision, setDecision] = useState<Decision>("allow");
  const add = async (event: FormEvent) => {
    event.preventDefault();
    const words = pattern.trim();
    if (words && (await onChange({ pattern: words, decision: project ? "allow" : decision }))) setPattern("");
  };
  return (
    <Group title="Commands" about={<>The most exact rule wins. A star stands for anything: <code>git push *</code></>}>
      <ul>
        {view.commands.map((rule) => (
          <li className="rule" key={`${rule.from} ${rule.pattern}`}>
            <span className="pill" data-tone={TONE[rule.decision]} title={DECISION_TEXT[rule.decision]}>
              {WORD[rule.decision]}
            </span>
            <code>{rule.pattern}</code>
            {rule.waiting ? (
              <span className="pill" data-tone="sun">
                Waiting for you
              </span>
            ) : null}
            <span className="set-note">{fromText(rule, kit)}</span>
            {rule.removable ? (
              <button type="button" className="icon-button" aria-label={`Remove the rule for ${rule.pattern}`} onClick={() => void onChange({ pattern: rule.pattern, decision: null })}>
                <Icon name="close" />
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {view.commands.length === 0 ? <p className="set-empty">No rules yet. Mitt runs what it can tell is harmless and asks for the rest.</p> : null}
      <form className="add-line" onSubmit={(event) => void add(event)}>
        <input className="mono" value={pattern} onChange={(event) => setPattern(event.target.value)} placeholder="pnpm test *" aria-label="A command, or a pattern for several" spellCheck={false} />
        {project ? null : <Segmented segments={NEW} value={decision} onChange={setDecision} label="What commands like it may do" className="decision" />}
        <button type="submit" className="button small" disabled={!pattern.trim()}>
          {project ? "Allow here" : "Add"}
        </button>
      </form>
    </Group>
  );
}

/** What a project's own files would run or widen, and whether the person allowed it. */
function Trusted({ projectId, project }: { projectId: string; project: string }) {
  const [items, setItems] = useState<ReadonlyArray<TrustState>>();
  const { busy, problem, run } = useSaving();
  useEffect(() => {
    let live = true;
    setItems(undefined);
    api.trust(projectId).then(
      (found) => live && setItems(found),
      () => live && setItems([]),
    );
    return () => {
      live = false;
    };
  }, [projectId]);
  if (!items?.length) return null;
  const waiting = items.filter((item) => !item.allowed);
  return (
    <Group
      title={`What ${project} brings`}
      about="Its own servers, hooks and rules. None of it applies until you allow it, and it asks again if it changes."
      action={
        waiting.length ? (
          <button type="button" className="button small primary" disabled={busy} onClick={() => void run(async () => setItems(await api.allow(projectId, waiting.map((item) => item.key))))}>
            {busy ? "Allowing…" : waiting.length === 1 ? "Allow it" : `Allow all ${waiting.length}`}
          </button>
        ) : undefined
      }
    >
      <ul className="trust-list">
        {[...waiting, ...items.filter((item) => item.allowed)].map((item) => (
          <TrustItem key={item.key} item={item} state />
        ))}
      </ul>
      <Problem>{problem}</Problem>
    </Group>
  );
}

/** What runs without asking, what asks, and what never runs. */
export function PermissionsSection({ projectId, project, state, onServers }: { projectId: string | null; project: Project | undefined; state: SetupState; onServers: () => void }) {
  const [view, setView] = useState<PermissionsView>();
  const [unread, setUnread] = useState<string>();
  const { problem, run } = useSaving();
  const kits = useKits(projectId);
  useEffect(() => {
    let live = true;
    setView(undefined);
    setUnread(undefined);
    api.permissions(projectId).then(
      (found) => live && setView(found),
      (cause: unknown) => live && setUnread(messageOf(cause)),
    );
    return () => {
      live = false;
    };
  }, [projectId]);
  const change = useCallback((next: Parameters<typeof api.setPermissions>[1]) => run(async () => setView(await api.setPermissions(projectId, next))), [projectId, run]);
  const tools = (state.setup?.servers ?? []).filter((server) => server.on).reduce((count, server) => count + (server.tools?.length ?? 0), 0);
  const name = project?.name ?? "this project";
  return (
    <>
      {projectId ? <Trusted projectId={projectId} project={name} /> : null}
      <Problem>{unread}</Problem>
      {view ? (
        <>
          <Group title="Files">
            <Line
              label="Changing files"
              about={view.edit.set === "project" ? "Set by this project's mitt.json." : projectId && view.edit.set ? "Your own rule, for every project." : "Inside the project. Anything outside it always asks."}
            >
              {projectId ? (
                <span className="pill" data-tone={TONE[view.edit.decision]}>
                  {DECISION_TEXT[view.edit.decision]}
                </span>
              ) : (
                <DecisionChoice value={view.edit.decision} onChange={(edit) => void change({ edit })} label="Changing files" />
              )}
            </Line>
          </Group>
          <Commands view={view} project={projectId ? name : undefined} kit={kits.current?.title ?? "chosen"} onChange={(command) => change({ command })} />
          <Problem>{problem}</Problem>
        </>
      ) : null}
      <Group title="Tools from MCP servers">
        <button type="button" className="choice choice-more" onClick={onServers}>
          <span className="choice-text">
            <span className="choice-name">Set with each server</span>
            <span className="choice-about">{tools ? `${tools} tools, each with its own answer` : "Each tool has its own answer"}</span>
          </span>
          <Icon name="forward" />
        </button>
      </Group>
    </>
  );
}
