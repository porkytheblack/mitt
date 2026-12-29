"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { api } from "@/lib/api";
import { plural } from "@/lib/describe";
import type { Decision, PluginView } from "@/lib/setup";
import type { ConfigChange, ConfigView } from "@/lib/types";
import type { Mood } from "@/lib/mitt/moods";
import { Mitt } from "../mitt/Mitt";
import { Segmented, type Segment } from "../motion";
import { Icon } from "../ui/Icon";

// The pieces every settings section is made of.

/** A card with its heading: one subject of a section. */
export function Group({ title, about, action, children }: { title?: string; about?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="set-group">
      {title || action ? (
        <header className="set-head">
          <div>
            {title ? <h2 className="set-title">{title}</h2> : null}
            {about ? <p className="set-about">{about}</p> : null}
          </div>
          {action}
        </header>
      ) : null}
      <div className="set-card">{children}</div>
    </section>
  );
}

/** One setting: what it is, and its control. */
export function Line({ label, about, children, stacked = false }: { label: ReactNode; about?: ReactNode; children?: ReactNode; stacked?: boolean }) {
  return (
    <div className="set-line" data-stacked={stacked ? "" : undefined}>
      <div className="set-text">
        <span className="set-label">{label}</span>
        {about ? <span className="set-note">{about}</span> : null}
      </div>
      {children ? <div className="set-control">{children}</div> : null}
    </div>
  );
}

const DECISIONS: ReadonlyArray<Segment<Decision>> = [
  { value: "allow", label: "Allow", title: "Runs without asking" },
  { value: "ask", label: "Ask", title: "Asks you each time" },
  { value: "deny", label: "Never", title: "Never runs: Mitt isn't offered it" },
];
/** What the choice reads as, for screen readers and titles. */
export const DECISION_TEXT: Readonly<Record<Decision, string>> = { allow: "Runs without asking", ask: "Asks you each time", deny: "Never runs" };

export function DecisionChoice({ value, onChange, label }: { value: Decision | undefined; onChange: (decision: Decision) => void; label: string }) {
  return <Segmented segments={DECISIONS} value={value ?? ("" as Decision)} onChange={onChange} label={label} className="decision" />;
}

const LIST = new Intl.ListFormat("en-GB");
/** "a, b and c". */
export const listed = (words: ReadonlyArray<string>): string => LIST.format(words);

/** "3 skills and 1 hook": what a plugin or a kit brings; empty when it brings nothing. */
export const brings = ({ skills, commands, agents, hooks, servers }: PluginView["has"]): string =>
  listed(
    ([[skills, "skill"], [commands, "command"], [agents, "agent"], [hooks, "hook"], [servers, "MCP server"]] as const)
      .filter(([count]) => count > 0)
      .map(([count, word]) => plural(count, word)),
  );

/** The daemon doesn't know what the page asked it for. */
export function Behind({ error }: { error: string }) {
  return (
    <Nothing mood="sleep" title="The daemon needs a restart">
      It is older than this page. Run <code>mitt daemon stop</code>, then <code>mitt daemon start</code>. <span className="set-hint">({error})</span>
    </Nothing>
  );
}

export const messageOf = (problem: unknown): string => (problem instanceof Error ? problem.message : String(problem));

/** Runs a change, one at a time, keeping what went wrong to show beside it. */
export function useSaving() {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  /** Answers whether it worked. */
  const run = useCallback(async (change: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    setProblem(undefined);
    try {
      await change();
      return true;
    } catch (cause) {
      setProblem(messageOf(cause));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, problem, setProblem, run };
}

/** Saves a change of the config, and keeps what went wrong for the group it was made in. */
export function useConfigChange(onConfig: (config: ConfigView) => void) {
  const { run, ...saving } = useSaving();
  return { ...saving, save: (change: ConfigChange) => run(async () => onConfig(await api.setConfig(change))) };
}

/** Hosts that a setting names: each can be taken off, and another added. */
export function Hosts({
  hosts,
  label,
  placeholder,
  takingOff,
  onChange,
}: {
  hosts: ReadonlyArray<string>;
  /** What one in the field is, for those who can't see what is around it. */
  label: string;
  placeholder: string;
  /** What taking one off means. */
  takingOff: (host: string) => string;
  /** Answers whether it was saved. */
  onChange: (hosts: ReadonlyArray<string>) => Promise<boolean>;
}) {
  const [host, setHost] = useState("");
  const add = async (event: FormEvent) => {
    event.preventDefault();
    // A whole address stands for its host.
    const next = host.trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    if (next && (await onChange([...new Set([...hosts, next])]))) setHost("");
  };
  return (
    <>
      {hosts.length ? (
        <div className="kinds">
          {hosts.map((name) => (
            <span key={name} className="kind kind-own">
              {name}
              <button type="button" aria-label={takingOff(name)} onClick={() => void onChange(hosts.filter((item) => item !== name))}>
                <Icon name="close" />
              </button>
            </span>
          ))}
        </div>
      ) : null}
      <form className="add-line" onSubmit={(event) => void add(event)}>
        <input className="mono" value={host} onChange={(event) => setHost(event.target.value)} placeholder={placeholder} aria-label={label} spellCheck={false} />
        <button type="submit" className="button small" disabled={!host.trim()}>
          Add
        </button>
      </form>
    </>
  );
}

/** "5 minutes", "1 hour". */
export const minutes = (count: number): string => (count < 60 ? plural(count, "minute") : plural(count / 60, "hour"));

/** One of a few things with names, each as its value and what it is called. */
export function Choice({ label, about, value, choices, onPick }: { label: string; about?: ReactNode; value: string; choices: ReadonlyArray<readonly [value: string, name: string]>; onPick: (value: string) => void }) {
  return (
    <Line label={label} about={about}>
      <select value={value} onChange={(event) => onPick(event.target.value)} aria-label={label}>
        {choices.map(([choice, name]) => (
          <option key={choice} value={choice}>
            {name}
          </option>
        ))}
      </select>
    </Line>
  );
}

/** One of a few numbers. Another that was written into the config file by hand is among them. */
export function Pick({
  label,
  about,
  value,
  choices,
  say = String,
  usual,
  onPick,
}: {
  label: string;
  about?: ReactNode;
  value: number | undefined;
  choices: ReadonlyArray<number>;
  say?: (count: number) => string;
  /** What holds while nothing is chosen, for a setting that can be left open. */
  usual?: string;
  /** `null`: left open. */
  onPick: (value: number | null) => void;
}) {
  const all = [...new Set([...choices, ...(value === undefined ? [] : [value])])].sort((a, b) => a - b);
  return (
    <Line label={label} about={about}>
      <select value={value ?? ""} onChange={(event) => onPick(event.target.value ? Number(event.target.value) : null)} aria-label={label}>
        {usual ? <option value="">{usual}</option> : null}
        {all.map((count) => (
          <option key={count} value={count}>
            {say(count)}
          </option>
        ))}
      </select>
    </Line>
  );
}

export function Problem({ children }: { children: ReactNode }) {
  return children ? (
    <p className="problem" role="alert">
      {children}
    </p>
  ) : null;
}

/** Where a key goes, said by the glove, which covers its eyes while one is typed in the same form. */
export function KeyNote({ children }: { children: ReactNode }) {
  const note = useRef<HTMLDivElement>(null);
  const [mood, setMood] = useState<Mood>("idle");
  useEffect(() => {
    const form = note.current?.closest("form");
    if (!form) return;
    const look = ({ target, type }: Event) => {
      const secret = type !== "focusout" && target instanceof HTMLInputElement && target.type === "password";
      setMood(!secret ? "idle" : target.value ? "shy" : "watch");
    };
    const moments = ["focusin", "input", "focusout"] as const;
    for (const moment of moments) form.addEventListener(moment, look);
    return () => {
      for (const moment of moments) form.removeEventListener(moment, look);
    };
  }, []);
  return (
    <div className="key-note" ref={note}>
      <Mitt mood={mood} scale={1} />
      <p className="form-note">{children}</p>
    </div>
  );
}

/** Nothing here yet: the glove, what this place is for, and the way to begin. */
export function Nothing({ mood = "glance", title, children, action }: { mood?: Mood; title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <Mitt mood={mood} scale={3} />
      <strong>{title}</strong>
      <span>{children}</span>
      {action}
    </div>
  );
}
