"use client";

import { useEffect, useState, type FormEvent } from "react";
import { api } from "@/lib/api";
import type { AutoProfileName, ConfigChange, ConfigView } from "@/lib/types";
import { Segmented, Swap } from "../motion";
import { Icon } from "../ui/Icon";
import { Group, Line, Problem, useSaving } from "./parts";

type AutoChange = NonNullable<ConfigChange["auto"]>;

const PROFILES: ReadonlyArray<{ readonly value: AutoProfileName; readonly label: string }> = [
  { value: "cautious", label: "Cautious" },
  { value: "balanced", label: "Balanced" },
  { value: "relaxed", label: "Relaxed" },
];

/** What each kind is called on the page, and what it covers in a few words. */
const KIND_LABEL: Readonly<Record<string, string>> = {
  delete: "Deleting what git can't restore",
  network: "Network",
  install: "Installing packages",
  git: "Git history and pushes",
  publish: "Publishing and deploys",
  system: "Outside the project",
  browser: "Acting on other sites",
};

const percent = (value: number) => `${Math.round(value * 100)}%`;

/** A share to set by dragging; it is saved once let go. */
function Dial({ label, about, value, min, said, own, profile, onSave, onReset }: { label: string; about: string; value: number; min: number; said: (value: number) => string; own: boolean; profile: string; onSave: (value: number) => void; onReset: () => void }) {
  const [at, setAt] = useState(value);
  useEffect(() => setAt(value), [value]);
  const save = () => at !== value && onSave(at);
  return (
    <Line label={label} about={about} stacked>
      <div className="dial">
        <input
          type="range"
          aria-label={label}
          aria-valuetext={said(at)}
          min={min}
          max={1}
          step={0.05}
          value={at}
          style={{ "--at": `${((at - min) / (1 - min)) * 100}%` } as React.CSSProperties}
          onChange={(event) => setAt(Number(event.target.value))}
          onPointerUp={save}
          onKeyUp={save}
        />
        <output>{said(at)}</output>
        {own ? (
          <button type="button" className="link" onClick={onReset}>
            Reset to {profile}
          </button>
        ) : (
          <span className="set-note">from {profile}</span>
        )}
      </div>
    </Line>
  );
}

/**
 * Auto mode: a profile to start from, how sure the reviewer must be, how much
 * risk a call may carry on its own, and the kinds of call that always come to
 * the person. Each change is saved at once; a setting left alone follows the
 * profile.
 */
export function AutoSection({ config, onConfig }: { config: ConfigView; onConfig: (config: ConfigView) => void }) {
  const { set, settings, profiles, kinds } = config.auto;
  const { problem, run } = useSaving();
  const [own, setOwn] = useState("");
  const save = (auto: AutoChange) => void run(async () => onConfig(await api.setConfig({ auto })));

  const asked = Object.keys(settings.ask);
  const ownKinds = asked.filter((name) => !(name in kinds));
  // The list as written: an own kind's full words, not its shortened name.
  const written = set.ask ?? profiles[settings.profile].ask;
  const toggle = (kind: string) => save({ ask: asked.includes(kind) ? written.filter((item) => item !== kind) : [...written, kind] });
  // An own kind's description is its words as written, tidied the way the daemon tidies them.
  const tidy = (words: string) => words.trim().replace(/\s+/g, " ").replace(/[.?!]+$/, "");
  const removeOwn = (name: string) => save({ ask: written.filter((item) => tidy(item) !== settings.ask[name]) });
  const addOwn = (event: FormEvent) => {
    event.preventDefault();
    const words = own.trim();
    if (words.length < 2) return;
    save({ ask: [...written, words] });
    setOwn("");
  };

  return (
    <>
      <Group title="How much it takes on" about="Start from one of these, then change what you like below.">
        <div className="set-pad">
          <Segmented segments={PROFILES} value={settings.profile} onChange={(profile) => save({ profile })} label="Auto mode profile" className="wide" />
          <p className="set-summary">
            <Swap>{profiles[settings.profile].summary}</Swap>
          </p>
        </div>
        <Dial
          label="How sure before it acts alone"
          about="Below this, the call comes to you."
          value={settings.confidence}
          min={0.5}
          said={percent}
          own={set.confidence !== undefined}
          profile={settings.profile}
          onSave={(confidence) => save({ confidence })}
          onReset={() => save({ confidence: null })}
        />
        <Dial
          label="Most risk it takes alone"
          about="The chance of a call being high risk that it may still run."
          value={settings.maxRisk}
          min={0}
          said={(value) => (value >= 1 ? "No limit" : percent(value))}
          own={set.maxRisk !== undefined}
          profile={settings.profile}
          onSave={(maxRisk) => save({ maxRisk })}
          onReset={() => save({ maxRisk: null })}
        />
      </Group>
      <Group
        title="Always brings to you"
        about="However sure the reviewer is."
        action={
          set.ask ? (
            <button type="button" className="link" onClick={() => save({ ask: null })}>
              Reset to {settings.profile}
            </button>
          ) : undefined
        }
      >
        <div className="set-pad">
          <div className="kinds">
            {Object.keys(kinds).map((kind) => (
              <button key={kind} type="button" className="kind" aria-pressed={asked.includes(kind)} title={kinds[kind]} onClick={() => toggle(kind)}>
                <span className="kind-mark" aria-hidden>
                  <Icon name="check" />
                </span>
                {KIND_LABEL[kind] ?? kind}
              </button>
            ))}
            {ownKinds.map((name) => (
              <span key={name} className="kind kind-own" title={settings.ask[name]}>
                {name}
                <button type="button" aria-label={`Stop bringing “${name}” to you`} onClick={() => removeOwn(name)}>
                  <Icon name="close" />
                </button>
              </span>
            ))}
          </div>
          <form className="add-line" onSubmit={addOwn}>
            <input value={own} onChange={(event) => setOwn(event.target.value)} maxLength={200} placeholder="Or in your own words: database migrations, anything in payments/…" aria-label="A kind of call to always bring to you, in your own words" />
            <button type="submit" className="button small" disabled={own.trim().length < 2}>
              Add
            </button>
          </form>
        </div>
      </Group>
      <Problem>{problem}</Problem>
      <p className="set-foot">Credentials, your config, anything outside the project and your own ask rules always come to you, whatever you set here.</p>
    </>
  );
}
