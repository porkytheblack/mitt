"use client";

import { useEffect, useId, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { api } from "@/lib/api";
import { modelNamed, useModelLists } from "@/lib/models";
import type { Initiative, Partner, PartnerChange, PartnerView, Remembered } from "@/lib/partner";
import type { ProfilesHere } from "@/lib/profiles";
import { THINKING_LEVELS, type ConfigView } from "@/lib/types";
import { Segmented, Swap, Unfold, type Segment } from "../motion";
import { ModelList, ThinkingChoice } from "../trays/ModelTray";
import { Icon } from "../ui/Icon";
import { Switch } from "../ui/Switch";
import { Tray, useTray } from "../ui/Tray";
import { Behind, Group, Line, Problem, messageOf, useSaving } from "./parts";

const INITIATIVES: ReadonlyArray<Segment<Initiative>> = [
  { value: "act", label: "Goes on" },
  { value: "offer", label: "Offers" },
  { value: "none", label: "Stops there" },
];
const INITIATIVE_TEXT: Readonly<Record<Initiative, string>> = {
  act: "When the next step is more of what you asked for and can be undone, it takes one by itself and tells you. Anything else it offers.",
  offer: "It tells you what came of it, with one or two things it could do next. It begins none before you say so.",
  none: "It tells you what came of it, and waits for you.",
};

/** A few words or a time, saved once the person is done with the field. */
function Written({ label, about, value, onSave, ...field }: { label: string; about?: ReactNode; value: string; onSave: (value: string) => void; type?: "time"; maxLength?: number; placeholder?: string; required?: boolean }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const save = () => {
    const next = text.trim();
    if (!next && field.required) return setText(value);
    if (next !== value) onSave(next);
  };
  return (
    <Line label={label} about={about}>
      <input {...field} className="set-input" aria-label={label} value={text} spellCheck={false} onChange={(event) => setText(event.target.value)} onBlur={save} onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()} />
    </Line>
  );
}

/** How the person wants it to work, as they would say it. */
function Instructions({ value, busy, onSave }: { value: string; busy: boolean; onSave: (text: string | null) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const id = useId();
  const changed = text.trim() !== value;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSave(text.trim() || null);
  };
  return (
    <form className="set-pad field" onSubmit={submit}>
      <label htmlFor={id} className="set-text">
        <span className="set-label">In your own words</span>
        <span className="set-note">It has this before it every time.</span>
      </label>
      <textarea id={id} rows={4} maxLength={4_000} value={text} onChange={(event) => setText(event.target.value)} placeholder="Keep messages to a line or two. Before a longer piece of work, tell me how you would go about it." />
      <Unfold open={changed}>
        <div className="set-actions">
          <button type="button" className="button small" onClick={() => setText(value)}>
            Undo
          </button>
          <button type="submit" className="button small primary" disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      </Unfold>
    </form>
  );
}

const WHEN = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

/** What it wrote down of the person, each to be taken out. */
function Memory({ name, busy }: { name: string; busy: boolean }) {
  const [entries, setEntries] = useState<ReadonlyArray<Remembered>>();
  const { problem, setProblem, run } = useSaving();
  // It writes these as it works.
  useEffect(() => {
    if (busy) return;
    let gone = false;
    api.partnerMemory().then(
      (next) => !gone && setEntries(next),
      (cause: unknown) => !gone && setProblem(messageOf(cause)),
    );
    return () => {
      gone = true;
    };
  }, [busy, setProblem]);
  return (
    <Group title="What it remembers" about={`${name} writes these down itself, and has them before it every time. What it forgets is still in your conversation.`}>
      {entries?.length ? (
        <ul>
          {entries.map(({ id, section, title, content, updatedAt }) => (
            <li key={id}>
              <Line
                label={
                  <>
                    {title ?? section}
                    <span className="set-hint">{[title ? section : undefined, WHEN.format(new Date(updatedAt))].filter(Boolean).join(" · ")}</span>
                  </>
                }
                about={<span className="set-words">{content}</span>}
              >
                <button type="button" className="icon-button" aria-label={`Forget ${title ?? section}`} title="Forget it" onClick={() => void run(async () => setEntries(await api.forget(id)))}>
                  <Icon name="trash" />
                </button>
              </Line>
            </li>
          ))}
        </ul>
      ) : null}
      {entries && !entries.length ? <p className="set-empty">Nothing yet. Tell it something it should still know in a month.</p> : null}
      <Problem>{problem}</Problem>
    </Group>
  );
}

function About({ view, config, profiles, running, onChange }: { view: PartnerView; config: ConfigView | undefined; profiles: ProfilesHere | undefined; running: boolean; onChange: Partner["change"] }) {
  const { name, person = "", timeZone, brief, briefOn, model, thinking, initiative, answers, others, instructions = "" } = view;
  const { busy, problem, run } = useSaving();
  const save = (change: PartnerChange) => void run(() => onChange(change));
  const tray = useTray("agent-model");
  const { lists } = useModelLists(true);
  const zones = useMemo(() => [...new Set([timeZone, ...Intl.supportedValuesOf("timeZone")])].sort(), [timeZone]);
  return (
    <>
      <Problem>{problem}</Problem>
      <Group title="The two of you">
        <Written label="Its name" value={name} maxLength={40} required onSave={(next) => save({ name: next })} />
        <Written label="What it calls you" value={person} maxLength={80} placeholder="Nothing in particular" onSave={(next) => save({ person: next || null })} />
        <Line label="Your time zone" about="For reminders and the brief.">
          <select value={timeZone} aria-label="Your time zone" onChange={(event) => save({ timeZone: event.target.value })}>
            {zones.map((zone) => (
              <option key={zone} value={zone}>
                {zone.replaceAll("_", " ")}
              </option>
            ))}
          </select>
        </Line>
      </Group>
      <Group title="How it works for you">
        <div className="set-pad">
          <span className="set-label">When something is done</span>
          <Segmented segments={INITIATIVES} value={initiative} onChange={(next) => save({ initiative: next })} label="When something is done" className="wide" />
          <p className="set-summary">
            <Swap>{INITIATIVE_TEXT[initiative]}</Swap>
          </p>
        </div>
        <Line label="Answers its sessions for you" about="When one asks to do what you plainly asked for, it says yes itself. Off, each question comes to you, with buttons to answer.">
          <Switch on={answers} label="Answers its sessions for you" onChange={(next) => save({ answers: next })} />
        </Line>
        {profiles && others !== undefined ? (
          <Line label="Knows your other agents" about="It and the agents of your other profiles can write each other, pass files on and look in on each other's work. Off, they don't hear of it, nor it of them.">
            <Switch on={others} label="Knows your other agents" onChange={(next) => save({ others: next })} />
          </Line>
        ) : null}
        <Instructions value={instructions} busy={busy} onSave={(next) => save({ instructions: next })} />
      </Group>
      <Group title="Morning brief">
        <Line label="Brief me every morning" about="What needs you, then what is new. Nothing when there is nothing.">
          <Switch on={briefOn} label="Brief me every morning" onChange={(next) => save({ briefOn: next })} />
        </Line>
        <Unfold open={briefOn}>
          <Written label="It comes at" type="time" value={brief} required onSave={(next) => save({ brief: next })} />
        </Unfold>
      </Group>
      <Group title="What it thinks with">
        <Line label={modelNamed(model ?? config?.chosen, lists) ?? "No model yet"} about={model ? `from ${lists?.find(({ provider }) => model.startsWith(`${provider}/`))?.name ?? model.slice(0, model.indexOf("/"))}, for this agent only` : "The same as new sessions."}>
          <button type="button" className="button small" data-tray="agent-model" onClick={(event) => tray.show(event.currentTarget)}>
            Change
          </button>
        </Line>
        <Line
          label="Thinking"
          about={
            thinking ? (
              <>
                For this agent only.{" "}
                <button type="button" className="link" onClick={() => save({ thinking: null })}>
                  Use the same as new sessions
                </button>
              </>
            ) : (
              "The same as new sessions, until you choose here."
            )
          }
        >
          <ThinkingChoice levels={THINKING_LEVELS} value={thinking ?? config?.thinking ?? "auto"} onChange={(level) => save({ thinking: level })} />
        </Line>
      </Group>
      <Memory name={name} busy={running} />
      <p className="set-foot">The sessions it starts go by your settings for Auto mode and Permissions.</p>
      <Tray tray={tray} title={`${name}'s model`} width={440}>
        <ModelList
          current={model ?? config?.chosen}
          fallback={config?.chosen}
          following={!model}
          onChoose={async (next) => {
            await onChange({ model: next });
            tray.close();
          }}
        />
      </Tray>
    </>
  );
}

/** The person's own agent: what it goes by, each change saved at once, and what it keeps of them. */
export function AgentSection({ partner: { view, state, change }, config, profiles }: { partner: Partner; config: ConfigView | undefined; profiles: ProfilesHere | undefined }) {
  if (view === null) return <Behind error="it has no personal agent" />;
  return view ? <About view={view} config={config} profiles={profiles} running={state.running} onChange={change} /> : null;
}
